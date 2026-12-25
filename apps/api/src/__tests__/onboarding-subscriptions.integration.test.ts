import crypto from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp, createDefaultAppContext } from "../app.js";
import { parseConfig } from "../config/env.js";
import { createLogger } from "../lib/logger.js";
import { createPrismaDatabase, type DatabaseHandles } from "../lib/prisma.js";
import { assertShopSellingAllowed } from "../modules/subscriptions/service.js";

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
  const secretParam = new URL(totpUri).searchParams.get("secret")!;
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

async function createAccount(
  app: ReturnType<typeof createApp>,
  email: string,
  name: string,
  enableMfa: boolean,
) {
  const agent = request.agent(app);
  const password = "StrongPassword!123";
  await agent
    .post("/api/auth/sign-up/email")
    .set("Origin", "http://localhost:3000")
    .send({ email, name, password });

  if (enableMfa) {
    const en = await agent
      .post("/api/auth/two-factor/enable")
      .set("Origin", "http://localhost:3000")
      .send({ password });
    const code = generateTotpFromUri(en.body.totpURI as string);
    await agent
      .post("/api/auth/two-factor/verify-totp")
      .set("Origin", "http://localhost:3000")
      .send({ code });
  }

  const csrf = (await agent.get("/api/v1/auth/csrf")).body.csrfToken as string;
  const me = await agent.get("/api/v1/identity/me");
  return { agent, csrf, userId: me.body.user.id as string };
}

describe("Phase 5 Seller Onboarding, Plans & Subscription Entitlements", () => {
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
    app = createApp(createDefaultAppContext(config, db, createLogger("error"), () => false));

    await db.prisma.paymentAttempt.deleteMany({
      where: { user: { email: { startsWith: "sub-test-" } } },
    });
    await db.prisma.shop.deleteMany({
      where: { slug: { startsWith: "sub-test-" } },
    });
    await db.prisma.sellerApplication.deleteMany({
      where: { proposedSlug: { startsWith: "sub-test-" } },
    });
    await db.prisma.user.deleteMany({
      where: { email: { startsWith: "sub-test-" } },
    });
  });

  afterAll(async () => {
    await db.disconnect();
  });

  it("handles application review, sandbox subscription activation/failure, and expiry restrictions without erasing data", async () => {
    const admin = await createAccount(app, "sub-test-admin@example.com", "Admin Mod", true);
    await db.prisma.user.update({
      where: { id: admin.userId },
      data: { platformRole: "MODERATOR" },
    });
    const seller = await createAccount(app, "sub-test-seller@example.com", "Seller Craft", true);
    const support = await createAccount(app, "sub-test-support@example.com", "Support User", true);
    await db.prisma.user.update({
      where: { id: support.userId },
      data: { platformRole: "SUPPORT" },
    });

    const plansRes = await request(app).get("/api/v1/public/plans");
    expect(plansRes.status).toBe(200);
    expect(plansRes.body.plans.length).toBeGreaterThanOrEqual(3);

    const applyRes = await seller.agent
      .post("/api/v1/seller-applications")
      .set("Origin", "http://localhost:3000")
      .set("x-csrf-token", seller.csrf)
      .send({
        proposedName: "Kutch Loom Studio",
        proposedSlug: "sub-test-kutch-loom",
        businessSummary: "Handwoven cotton textiles and natural dyed craft goods for demo.",
      });
    expect(applyRes.status).toBe(201);
    const applicationId = applyRes.body.application.id as string;

    // SUPPORT platform role cannot approve shops (MODERATOR / SUPER_ADMIN only)
    const supportDeny = await support.agent
      .post(`/api/v1/admin/seller-applications/${applicationId}/review`)
      .set("Origin", "http://localhost:3000")
      .set("x-csrf-token", support.csrf)
      .send({ decision: "APPROVE" });
    expect(supportDeny.status).toBe(403);

    // MODERATOR approves application -> Shop created in PENDING_ONBOARDING
    const approveRes = await admin.agent
      .post(`/api/v1/admin/seller-applications/${applicationId}/review`)
      .set("Origin", "http://localhost:3000")
      .set("x-csrf-token", admin.csrf)
      .send({ decision: "APPROVE", reviewNotes: "Approved for demo" });
    expect(approveRes.status).toBe(200);
    const shopId = approveRes.body.shop.id as string;
    expect(approveRes.body.shop.status).toBe("PENDING_ONBOARDING");

    // Before subscription payment, new selling is restricted
    await expect(assertShopSellingAllowed(db.prisma, shopId)).rejects.toThrow();

    // Simulated payment failure keeps shop in PENDING_ONBOARDING
    const failSub = await seller.agent
      .post(`/api/v1/shops/${shopId}/subscription/checkout`)
      .set("Origin", "http://localhost:3000")
      .set("x-csrf-token", seller.csrf)
      .send({
        planCode: "artisan-growth",
        idempotencyKey: "sub-checkout-fail-001",
        simulatorOutcome: "FAIL",
      });
    expect(failSub.status).toBe(402);

    // Simulated success activates subscription and shop
    const okSub = await seller.agent
      .post(`/api/v1/shops/${shopId}/subscription/checkout`)
      .set("Origin", "http://localhost:3000")
      .set("x-csrf-token", seller.csrf)
      .send({
        planCode: "artisan-growth",
        idempotencyKey: "sub-checkout-ok-001",
        simulatorOutcome: "SUCCEED",
      });
    expect(okSub.status).toBe(201);
    expect(okSub.body.subscription.status).toBe("ACTIVE");

    // Idempotent replay returns existing payment without double billing
    const replaySub = await seller.agent
      .post(`/api/v1/shops/${shopId}/subscription/checkout`)
      .set("Origin", "http://localhost:3000")
      .set("x-csrf-token", seller.csrf)
      .send({
        planCode: "artisan-growth",
        idempotencyKey: "sub-checkout-ok-001",
      });
    expect(replaySub.status).toBe(200);
    expect(replaySub.body.idempotentReplay).toBe(true);

    // Selling is now allowed
    const activeSub = await assertShopSellingAllowed(db.prisma, shopId);
    expect(activeSub.plan.code).toBe("artisan-growth");

    // Canceling restricts new selling while preserving shop & audit access
    const cancelRes = await seller.agent
      .post(`/api/v1/shops/${shopId}/subscription/cancel`)
      .set("Origin", "http://localhost:3000")
      .set("x-csrf-token", seller.csrf);
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.subscription.status).toBe("CANCELED");

    await expect(assertShopSellingAllowed(db.prisma, shopId)).rejects.toThrow();

    // Shop owner retains audit/operations access even while restricted
    const auditAccess = await seller.agent.get(`/api/v1/shops/${shopId}/audit`);
    expect(auditAccess.status).toBe(200);
  });
});
