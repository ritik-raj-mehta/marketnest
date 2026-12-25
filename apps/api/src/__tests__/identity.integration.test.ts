import crypto from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp, createDefaultAppContext } from "../app.js";
import { parseConfig } from "../config/env.js";
import { createLogger } from "../lib/logger.js";
import { createPrismaDatabase, type DatabaseHandles } from "../lib/prisma.js";

function decodeBase32(input: string): Buffer {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const cleaned = input.replace(/=+$/g, "").toUpperCase();
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of cleaned) {
    const idx = alphabet.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

function generateTotpFromUri(totpUri: string): string {
  const parsed = new URL(totpUri);
  const secretParam = parsed.searchParams.get("secret");
  if (!secretParam) throw new Error("Missing secret in TOTP URI");
  // Better Auth encodes secret bytes or string base32; try standard base32 decoded key
  const key = decodeBase32(secretParam);
  const counter = Math.floor(Date.now() / 1000 / 30);
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const hmac = crypto.createHmac("sha1", key).update(buf).digest();
  const offset = hmac[hmac.length - 1]! & 0x0f;
  const code =
    ((hmac[offset]! & 0x7f) << 24) |
    ((hmac[offset + 1]! & 0xff) << 16) |
    ((hmac[offset + 2]! & 0xff) << 8) |
    (hmac[offset + 3]! & 0xff);
  return String(code % 1_000_000).padStart(6, "0");
}

describe("Phase 4.1 Identity, Sessions, TOTP MFA & Address Isolation", () => {
  const config = parseConfig({
    NODE_ENV: "test",
    PORT: "4000",
    LOG_LEVEL: "error",
    APP_URL: "http://localhost:3000",
    ALLOWED_ORIGINS: "http://localhost:3000",
    DATABASE_URL:
      process.env.TEST_DATABASE_URL ||
      process.env.DATABASE_URL ||
      "postgresql://postgres:postgres@127.0.0.1:55433/marketnest_test?schema=public",
    BETTER_AUTH_SECRET: "test-better-auth-secret-minimum-32-chars",
    CSRF_SECRET: "test-csrf-secret-minimum-32-characters",
    PAYMENTS_MODE: "simulator",
    STORAGE_MODE: "seed_only",
    EMAIL_MODE: "dev_sink",
    AUTH_RATE_LIMIT_MAX: "500",
  });

  let db: DatabaseHandles;
  let app: ReturnType<typeof createApp>;

  beforeAll(async () => {
    db = createPrismaDatabase(config.DATABASE_URL, 3);
    const logger = createLogger("error");
    app = createApp(createDefaultAppContext(config, db, logger, () => false));

    await db.prisma.rateLimitBucket.deleteMany({
      where: { key: { startsWith: "auth-" } },
    });
    await db.prisma.emailOutbox.deleteMany({
      where: { toEmail: { startsWith: "id-test-" } },
    });
    await db.prisma.user.deleteMany({
      where: { email: { startsWith: "id-test-" } },
    });
  });

  afterAll(async () => {
    await db.disconnect();
  });

  it("registers user safely (blocking platformRole mass assignment), manages addresses/sessions, and revokes sessions immediately", async () => {
    const aliceAgent = request.agent(app);
    const bobAgent = request.agent(app);

    const signUpAlice = await aliceAgent
      .post("/api/auth/sign-up/email")
      .set("Origin", "http://localhost:3000")
      .send({
        name: "Alice Craft",
        email: "id-test-alice@example.com",
        password: "StrongPassword!123",
        platformRole: "SUPER_ADMIN", // must be ignored
      });
    expect(signUpAlice.status).toBe(200);
    const setCookies = signUpAlice.headers["set-cookie"] ?? [];
    expect(setCookies.some((c) => c.includes("HttpOnly") && c.includes("SameSite=Lax"))).toBe(true);

    const meRes = await aliceAgent.get("/api/v1/identity/me");
    expect(meRes.status).toBe(200);
    expect(meRes.body.user.email).toBe("id-test-alice@example.com");
    expect(meRes.body.user.platformRole).toBe("USER");

    const csrfRes = await aliceAgent.get("/api/v1/auth/csrf");
    const csrfToken = csrfRes.body.csrfToken as string;

    // Create address for Alice
    const addrRes = await aliceAgent
      .post("/api/v1/identity/addresses")
      .set("Origin", "http://localhost:3000")
      .set("x-csrf-token", csrfToken)
      .send({
        label: "Studio",
        fullName: "Alice Craft",
        phone: "+91 9876543210",
        line1: "42 Pottery Lane",
        city: "Jaipur",
        state: "Rajasthan",
        postalCode: "302001",
        isDefault: true,
      });
    expect(addrRes.status).toBe(201);
    const addressId = addrRes.body.address.id as string;

    // Register Bob and verify Bob cannot access or delete Alice's address
    await bobAgent
      .post("/api/auth/sign-up/email")
      .set("Origin", "http://localhost:3000")
      .send({
        name: "Bob Buyer",
        email: "id-test-bob@example.com",
        password: "StrongPassword!123",
      });
    const bobCsrf = (await bobAgent.get("/api/v1/auth/csrf")).body.csrfToken as string;

    const bobDelete = await bobAgent
      .delete(`/api/v1/identity/addresses/${addressId}`)
      .set("Origin", "http://localhost:3000")
      .set("x-csrf-token", bobCsrf);
    expect(bobDelete.status).toBe(404);

    // Revoke Alice's own session -> immediate 401 on subsequent request
    const sessionsRes = await aliceAgent.get("/api/v1/identity/sessions");
    expect(sessionsRes.status).toBe(200);
    const currentSessionId = sessionsRes.body.currentSessionId as string;

    const revokeRes = await aliceAgent
      .delete(`/api/v1/identity/sessions/${currentSessionId}`)
      .set("Origin", "http://localhost:3000")
      .set("x-csrf-token", csrfToken);
    expect(revokeRes.status).toBe(204);

    const meAfterRevoke = await aliceAgent.get("/api/v1/identity/me");
    expect(meAfterRevoke.status).toBe(401);
  });

  it("enables and verifies TOTP MFA and logs password reset safely to dev sink without token leakage", async () => {
    const mfaAgent = request.agent(app);

    const signUp = await mfaAgent
      .post("/api/auth/sign-up/email")
      .set("Origin", "http://localhost:3000")
      .send({
        name: "Mira Admin",
        email: "id-test-mfa@example.com",
        password: "StrongPassword!123",
      });
    expect(signUp.status).toBe(200);

    const enableRes = await mfaAgent
      .post("/api/auth/two-factor/enable")
      .set("Origin", "http://localhost:3000")
      .send({
        password: "StrongPassword!123",
      });
    expect(enableRes.status).toBe(200);
    expect(enableRes.body.totpURI).toContain("otpauth://totp/");
    expect(Array.isArray(enableRes.body.backupCodes)).toBe(true);

    const totpCode = generateTotpFromUri(enableRes.body.totpURI as string);
    const verifyRes = await mfaAgent
      .post("/api/auth/two-factor/verify-totp")
      .set("Origin", "http://localhost:3000")
      .send({ code: totpCode });
    expect(verifyRes.status).toBe(200);

    const meAfterMfa = await mfaAgent.get("/api/v1/identity/me");
    expect(meAfterMfa.status).toBe(200);
    expect(meAfterMfa.body.user.twoFactorEnabled).toBe(true);

    // Password reset request records safe dev sink entry without exposing tokens
    const resetReq = await request(app)
      .post("/api/auth/request-password-reset")
      .set("Origin", "http://localhost:3000")
      .send({
        email: "id-test-mfa@example.com",
        redirectTo: "http://localhost:3000/auth/reset",
      });
    expect(resetReq.status).toBe(200);

    const outbox = await db.prisma.emailOutbox.findMany({
      where: { toEmail: "id-test-mfa@example.com" },
    });
    expect(outbox).toHaveLength(1);
    expect(outbox[0]!.status).toBe("QUEUED_DEV_SINK");
    expect(outbox[0]!.bodyPreview).toContain("token redacted");
  });
});
