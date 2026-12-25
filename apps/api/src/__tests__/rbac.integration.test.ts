import crypto from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp, createDefaultAppContext } from "../app.js";
import { parseConfig } from "../config/env.js";
import { createLogger } from "../lib/logger.js";
import { createPrismaDatabase, type DatabaseHandles } from "../lib/prisma.js";
import { provisionDefaultRolesForShop } from "../modules/permissions/service.js";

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

async function signUpAndGetCsrf(
  app: ReturnType<typeof createApp>,
  email: string,
  name: string,
  enableMfa = false,
) {
  const agent = request.agent(app);
  const password = "StrongPassword!123";
  const su = await agent
    .post("/api/auth/sign-up/email")
    .set("Origin", "http://localhost:3000")
    .send({ email, name, password });
  expect(su.status).toBe(200);

  if (enableMfa) {
    const en = await agent
      .post("/api/auth/two-factor/enable")
      .set("Origin", "http://localhost:3000")
      .send({ password });
    expect(en.status).toBe(200);
    const code = generateTotpFromUri(en.body.totpURI as string);
    const vf = await agent
      .post("/api/auth/two-factor/verify-totp")
      .set("Origin", "http://localhost:3000")
      .send({ code });
    expect(vf.status).toBe(200);
  }

  const csrf = (await agent.get("/api/v1/auth/csrf")).body.csrfToken as string;
  const me = await agent.get("/api/v1/identity/me");
  return { agent, csrf, userId: me.body.user.id as string };
}

describe("Phase 4.2 Shop-Scoped RBAC, Anti-Escalation, Cross-Shop Isolation & Revocation", () => {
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

    await db.prisma.shop.deleteMany({
      where: { slug: { startsWith: "rbac-test-" } },
    });
    await db.prisma.user.deleteMany({
      where: { email: { startsWith: "rbac-test-" } },
    });
  });

  afterAll(async () => {
    await db.disconnect();
  });

  it("enforces owner MFA, prevents privilege escalation & final owner removal, isolates cross-shop requests, revokes immediately, and transfers ownership", async () => {
    const ownerNoMfa = await signUpAndGetCsrf(
      app,
      "rbac-test-owner-nomfa@example.com",
      "NoMfa Owner",
      false,
    );
    const ownerA = await signUpAndGetCsrf(app, "rbac-test-ownera@example.com", "Owner A", true);
    const staffA = await signUpAndGetCsrf(app, "rbac-test-staffa@example.com", "Staff A", true);
    const ownerB = await signUpAndGetCsrf(app, "rbac-test-ownerb@example.com", "Owner B", true);

    // Provision Shop A (with ownerNoMfa initially) & Shop B (with ownerB)
    const { shopA, shopB, ownerNoMfaMembershipId, ownerAMembershipId } =
      await db.prisma.$transaction(async (tx) => {
        const sA = await tx.shop.create({
          data: {
            slug: "rbac-test-shop-a",
            name: "RBAC Shop A",
            ownerId: ownerA.userId,
            status: "ACTIVE",
          },
        });
        const rolesA = await provisionDefaultRolesForShop(tx, sA.id);
        const ownerMem = await tx.membership.create({
          data: {
            shopId: sA.id,
            userId: ownerA.userId,
            roleId: rolesA.OWNER!,
            status: "ACTIVE",
          },
        });
        const noMfaMem = await tx.membership.create({
          data: {
            shopId: sA.id,
            userId: ownerNoMfa.userId,
            roleId: rolesA.OWNER!,
            status: "ACTIVE",
          },
        });

        const sB = await tx.shop.create({
          data: {
            slug: "rbac-test-shop-b",
            name: "RBAC Shop B",
            ownerId: ownerB.userId,
            status: "ACTIVE",
          },
        });
        const rolesB = await provisionDefaultRolesForShop(tx, sB.id);
        await tx.membership.create({
          data: {
            shopId: sB.id,
            userId: ownerB.userId,
            roleId: rolesB.OWNER!,
            status: "ACTIVE",
          },
        });

        return {
          shopA: sA,
          shopB: sB,
          ownerNoMfaMembershipId: noMfaMem.id,
          ownerAMembershipId: ownerMem.id,
        };
      });

    // 1. Owner without MFA is rejected with 403 MFA_REQUIRED
    const mfaFail = await ownerNoMfa.agent
      .get(`/api/v1/shops/${shopA.id}/roles`)
      .set("Origin", "http://localhost:3000");
    expect(mfaFail.status).toBe(403);
    expect(mfaFail.body.error.code).toBe("MFA_REQUIRED");

    // Remove extra ownerNoMfa membership cleanly so only Owner A remains final owner
    const delExtraOwner = await ownerA.agent
      .delete(`/api/v1/shops/${shopA.id}/staff/${ownerNoMfaMembershipId}`)
      .set("Origin", "http://localhost:3000")
      .set("x-csrf-token", ownerA.csrf);
    expect(delExtraOwner.status).toBe(204);

    // 2. Final owner protection: deleting or demoting Owner A must fail with 409 CONFLICT
    const rolesRes = await ownerA.agent.get(`/api/v1/shops/${shopA.id}/roles`);
    expect(rolesRes.status).toBe(200);
    const managerRole = (rolesRes.body.roles as Array<{ id: string; key: string }>).find(
      (r) => r.key === "MANAGER",
    )!;

    const delFinalOwner = await ownerA.agent
      .delete(`/api/v1/shops/${shopA.id}/staff/${ownerAMembershipId}`)
      .set("Origin", "http://localhost:3000")
      .set("x-csrf-token", ownerA.csrf);
    expect(delFinalOwner.status).toBe(409);

    const demoteFinalOwner = await ownerA.agent
      .patch(`/api/v1/shops/${shopA.id}/staff/${ownerAMembershipId}`)
      .set("Origin", "http://localhost:3000")
      .set("x-csrf-token", ownerA.csrf)
      .send({ roleId: managerRole.id });
    expect(demoteFinalOwner.status).toBe(409);

    // 3. Owner A creates custom role & invites Staff A as MANAGER
    const customRoleRes = await ownerA.agent
      .post(`/api/v1/shops/${shopA.id}/roles`)
      .set("Origin", "http://localhost:3000")
      .set("x-csrf-token", ownerA.csrf)
      .send({
        key: "junior-support",
        name: "Junior Support",
        capabilities: ["orders.read", "returns.review"],
        maxRefundLimitMinor: 100_00,
      });
    expect(customRoleRes.status).toBe(201);

    const inviteRes = await ownerA.agent
      .post(`/api/v1/shops/${shopA.id}/staff/invitations`)
      .set("Origin", "http://localhost:3000")
      .set("x-csrf-token", ownerA.csrf)
      .send({
        email: "rbac-test-staffa@example.com",
        roleId: managerRole.id,
      });
    expect(inviteRes.status).toBe(201);
    const inviteToken = inviteRes.body.inviteToken as string;

    const acceptRes = await staffA.agent
      .post("/api/v1/staff-invitations/accept")
      .set("Origin", "http://localhost:3000")
      .set("x-csrf-token", staffA.csrf)
      .send({ inviteToken });
    expect(acceptRes.status).toBe(200);
    const staffAMembershipId = acceptRes.body.membership.id as string;

    // 4. Manager (Staff A) can list Shop A roles, CANNOT invite an OWNER (anti-escalation!), CANNOT access Shop B
    const staffListA = await staffA.agent.get(`/api/v1/shops/${shopA.id}/roles`);
    expect(staffListA.status).toBe(200);

    const ownerRole = (rolesRes.body.roles as Array<{ id: string; key: string }>).find(
      (r) => r.key === "OWNER",
    )!;
    const escalateInvite = await staffA.agent
      .post(`/api/v1/shops/${shopA.id}/staff/invitations`)
      .set("Origin", "http://localhost:3000")
      .set("x-csrf-token", staffA.csrf)
      .send({
        email: "rbac-test-someone@example.com",
        roleId: ownerRole.id,
      });
    expect(escalateInvite.status).toBe(403);

    const crossShopAttempt = await staffA.agent.get(`/api/v1/shops/${shopB.id}/roles`);
    expect(crossShopAttempt.status).toBe(403);

    // 5. Ownership transfer (Owner A -> Staff A), then verify new owner can revoke old owner immediately
    const transferRes = await ownerA.agent
      .post(`/api/v1/shops/${shopA.id}/transfer-ownership`)
      .set("Origin", "http://localhost:3000")
      .set("x-csrf-token", ownerA.csrf)
      .send({ targetMembershipId: staffAMembershipId });
    expect(transferRes.status).toBe(200);

    // Old owner (now MANAGER) can no longer transfer ownership
    const oldOwnerTransfer = await ownerA.agent
      .post(`/api/v1/shops/${shopA.id}/transfer-ownership`)
      .set("Origin", "http://localhost:3000")
      .set("x-csrf-token", ownerA.csrf)
      .send({ targetMembershipId: staffAMembershipId });
    expect(oldOwnerTransfer.status).toBe(403);

    // New owner revokes old owner's membership -> immediate 403 on next request
    const revokeOldOwner = await staffA.agent
      .delete(`/api/v1/shops/${shopA.id}/staff/${ownerAMembershipId}`)
      .set("Origin", "http://localhost:3000")
      .set("x-csrf-token", staffA.csrf);
    expect(revokeOldOwner.status).toBe(204);

    const revokedNextReq = await ownerA.agent.get(`/api/v1/shops/${shopA.id}/roles`);
    expect(revokedNextReq.status).toBe(403);

    // Audit log captured all permission & ownership events
    const auditRes = await staffA.agent.get(`/api/v1/shops/${shopA.id}/audit`);
    expect(auditRes.status).toBe(200);
    const actions = (auditRes.body.entries as Array<{ action: string }>).map((e) => e.action);
    expect(actions).toContain("shop.ownership_transferred");
    expect(actions).toContain("staff.membership_revoked");
    expect(actions).toContain("permissions.role_created");
  });
});
