import crypto from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp, createDefaultAppContext } from "../app.js";
import { parseConfig } from "../config/env.js";
import { createLogger } from "../lib/logger.js";
import { createPrismaDatabase, type DatabaseHandles } from "../lib/prisma.js";
import { ensureDefaultCategories } from "../modules/catalog/service.js";
import { provisionDefaultRolesForShop } from "../modules/permissions/service.js";
import { ensureDefaultPlans } from "../modules/subscriptions/service.js";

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
    await agent
      .post("/api/auth/two-factor/verify-totp")
      .set("Origin", "http://localhost:3000")
      .send({ code: generateTotpFromUri(en.body.totpURI as string) });
  }

  const csrf = (await agent.get("/api/v1/auth/csrf")).body.csrfToken as string;
  const me = await agent.get("/api/v1/identity/me");
  return { agent, csrf, userId: me.body.user.id as string };
}

describe("Phases 11 & 12 Platform Moderation, Tiered Admin RBAC, Disputes, Notifications & Jobs", () => {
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

  async function cleanup() {
    await db.prisma.supportDispute.deleteMany({
      where: { user: { email: { startsWith: "adm-test-" } } },
    });
    await db.prisma.notification.deleteMany({
      where: { user: { email: { startsWith: "adm-test-" } } },
    });
    await db.prisma.auditEntry.deleteMany({
      where: { actorUser: { email: { startsWith: "adm-test-" } } },
    });
    await db.prisma.job.deleteMany({
      where: { idempotencyKey: { startsWith: "adm-test-" } },
    });
    await db.prisma.return.deleteMany({
      where: { sellerOrder: { shop: { slug: { startsWith: "adm-test-" } } } },
    });
    await db.prisma.refund.deleteMany({
      where: { parentOrder: { user: { email: { startsWith: "adm-test-" } } } },
    });
    await db.prisma.commissionEntry.deleteMany({
      where: { shop: { slug: { startsWith: "adm-test-" } } },
    });
    await db.prisma.settlementEntry.deleteMany({
      where: { shop: { slug: { startsWith: "adm-test-" } } },
    });
    await db.prisma.shipment.deleteMany({
      where: { sellerOrder: { shop: { slug: { startsWith: "adm-test-" } } } },
    });
    await db.prisma.orderLine.deleteMany({
      where: { sellerOrder: { shop: { slug: { startsWith: "adm-test-" } } } },
    });
    await db.prisma.sellerOrder.deleteMany({
      where: { shop: { slug: { startsWith: "adm-test-" } } },
    });
    await db.prisma.paymentAttempt.deleteMany({
      where: { user: { email: { startsWith: "adm-test-" } } },
    });
    await db.prisma.parentOrder.deleteMany({
      where: { user: { email: { startsWith: "adm-test-" } } },
    });
    await db.prisma.reservation.deleteMany({
      where: { shop: { slug: { startsWith: "adm-test-" } } },
    });
    await db.prisma.checkoutAttempt.deleteMany({
      where: { user: { email: { startsWith: "adm-test-" } } },
    });
    await db.prisma.shop.deleteMany({
      where: { slug: { startsWith: "adm-test-" } },
    });
    await db.prisma.plan.deleteMany({
      where: { code: "adm-test-atelier" },
    });
    await db.prisma.user.deleteMany({
      where: { email: { startsWith: "adm-test-" } },
    });
  }

  beforeAll(async () => {
    db = createPrismaDatabase(config.DATABASE_URL, 5);
    app = createApp(createDefaultAppContext(config, db, createLogger("error"), () => false));
    await cleanup();
    await ensureDefaultPlans(db.prisma);
    await ensureDefaultCategories(db.prisma);
  });

  afterAll(async () => {
    await db.disconnect();
  });

  it("enforces MFA and tiered admin RBAC, moderates shops/listings, resolves customer disputes with notifications, and requeues dead-letter jobs", async () => {
    const superNoMfa = await createAccount(app, "adm-test-super@example.com", "Super Admin", false);
    const mod = await createAccount(app, "adm-test-mod@example.com", "Moderator One", true);
    const support = await createAccount(app, "adm-test-support@example.com", "Support One", true);
    const seller = await createAccount(app, "adm-test-seller@example.com", "Seller One", true);
    const buyer = await createAccount(app, "adm-test-buyer@example.com", "Buyer One", false);

    await db.prisma.user.update({
      where: { id: superNoMfa.userId },
      data: { platformRole: "SUPER_ADMIN" },
    });
    await db.prisma.user.update({
      where: { id: mod.userId },
      data: { platformRole: "MODERATOR" },
    });
    await db.prisma.user.update({
      where: { id: support.userId },
      data: { platformRole: "SUPPORT" },
    });

    // 1. SUPER_ADMIN without MFA must be rejected with 403 MFA_REQUIRED
    const mfaBlocked = await superNoMfa.agent.get("/api/v1/admin/reports");
    expect(mfaBlocked.status).toBe(403);
    expect(mfaBlocked.body.error.code).toBe("MFA_REQUIRED");

    // Enable MFA on SUPER_ADMIN -> now succeeds
    const en = await superNoMfa.agent
      .post("/api/auth/two-factor/enable")
      .set("Origin", "http://localhost:3000")
      .send({ password: "StrongPassword!123" });
    await superNoMfa.agent
      .post("/api/auth/two-factor/verify-totp")
      .set("Origin", "http://localhost:3000")
      .send({ code: generateTotpFromUri(en.body.totpURI as string) });

    expect((await superNoMfa.agent.get("/api/v1/admin/reports")).status).toBe(200);

    // 2. Seed an active shop & published product for Seller One
    const plan = await db.prisma.plan.findUniqueOrThrow({ where: { code: "starter-free" } });
    const cat = await db.prisma.category.findUniqueOrThrow({ where: { slug: "handloom-textiles" } });

    const { shop, product, variant } = await db.prisma.$transaction(async (tx) => {
      const s = await tx.shop.create({
        data: {
          slug: "adm-test-loom-studio",
          name: "ADM Loom Studio",
          status: "ACTIVE",
          ownerId: seller.userId,
        },
      });
      const roles = await provisionDefaultRolesForShop(tx, s.id);
      await tx.membership.create({
        data: { shopId: s.id, userId: seller.userId, roleId: roles.OWNER!, status: "ACTIVE" },
      });
      await tx.subscription.create({
        data: {
          shopId: s.id,
          planId: plan.id,
          status: "ACTIVE",
          providerMode: "simulator",
          currentPeriodStart: new Date(),
          currentPeriodEnd: new Date(Date.now() + 86_400_000 * 30),
        },
      });
      const p = await tx.product.create({
        data: {
          shopId: s.id,
          categoryId: cat.id,
          slug: "khadi-shawl",
          title: "Handwoven Khadi Shawl",
          description: "Natural cotton shawl woven on pit looms.",
          status: "PUBLISHED",
          moderationStatus: "APPROVED",
        },
      });
      const v = await tx.variant.create({
        data: {
          productId: p.id,
          shopId: s.id,
          sku: "ADM-SHAWL-01",
          title: "Undyed Ivory",
          attributesJson: { color: "Ivory" },
          priceMinor: 150_000,
          stockOnHand: 5,
          stockReserved: 0,
        },
      });
      return { shop: s, product: p, variant: v };
    });

    // 3. Buyer purchases 1 unit in sandbox simulator so order & commission telemetry exist
    const addrRes = await buyer.agent
      .post("/api/v1/identity/addresses")
      .set("Origin", "http://localhost:3000")
      .set("x-csrf-token", buyer.csrf)
      .send({
        label: "Home",
        fullName: "Buyer One",
        phone: "+91 9811111111",
        line1: "42 Craft Lane",
        city: "Jaipur",
        state: "Rajasthan",
        postalCode: "302001",
      });
    expect(addrRes.status).toBe(201);

    await buyer.agent
      .post("/api/v1/cart/items")
      .set("Origin", "http://localhost:3000")
      .set("x-csrf-token", buyer.csrf)
      .send({ variantId: variant.id, quantity: 1 });

    const attemptRes = await buyer.agent
      .post("/api/v1/checkout/attempts")
      .set("Origin", "http://localhost:3000")
      .set("x-csrf-token", buyer.csrf)
      .send({
        addressId: addrRes.body.address.id,
        idempotencyKey: "adm-test-checkout-1",
      });
    expect(attemptRes.status).toBe(201);

    const payRes = await buyer.agent
      .post(`/api/v1/checkout/attempts/${attemptRes.body.checkoutAttempt.id}/simulate-pay`)
      .set("Origin", "http://localhost:3000")
      .set("x-csrf-token", buyer.csrf)
      .send({ outcome: "SUCCEED" });
    expect(payRes.status).toBe(200);
    const parentOrderId = attemptRes.body.parentOrder.id as string;

    // 4. Tiered role isolation checks
    // Regular USER denied on admin routes
    expect((await buyer.agent.get("/api/v1/admin/disputes")).status).toBe(403);

    // MODERATOR allowed shops & listings, denied plans/reports/disputes/diagnostics
    expect((await mod.agent.get("/api/v1/admin/shops")).status).toBe(200);
    expect((await mod.agent.get("/api/v1/admin/listings")).status).toBe(200);
    expect((await mod.agent.get("/api/v1/admin/plans")).status).toBe(403);
    expect((await mod.agent.get("/api/v1/admin/reports")).status).toBe(403);
    expect((await mod.agent.get("/api/v1/admin/disputes")).status).toBe(403);
    expect((await mod.agent.get("/api/v1/admin/diagnostics/payments")).status).toBe(403);

    // SUPPORT allowed disputes & diagnostics & scoped audit, denied shops/listings/plans/reports
    expect((await support.agent.get("/api/v1/admin/disputes")).status).toBe(200);
    expect((await support.agent.get("/api/v1/admin/diagnostics/payments")).status).toBe(200);
    expect((await support.agent.get("/api/v1/admin/audit")).status).toBe(200);
    expect((await support.agent.get("/api/v1/admin/shops")).status).toBe(403);
    expect((await support.agent.get("/api/v1/admin/listings")).status).toBe(403);
    expect((await support.agent.get("/api/v1/admin/plans")).status).toBe(403);
    expect((await support.agent.get("/api/v1/admin/reports")).status).toBe(403);

    // 5. Buyer opens a support dispute -> Support resolves it -> Buyer gets notification & marks read
    const disputeCreate = await buyer.agent
      .post("/api/v1/disputes")
      .set("Origin", "http://localhost:3000")
      .set("x-csrf-token", buyer.csrf)
      .send({
        parentOrderId,
        subject: "Parcel delayed at sorting hub",
        description: "Tracking has not moved in 48 hours; please inspect simulated carrier status.",
      });
    expect(disputeCreate.status).toBe(201);
    const disputeId = disputeCreate.body.dispute.id as string;

    const myDisputes = await buyer.agent.get("/api/v1/disputes/mine");
    expect(myDisputes.status).toBe(200);
    expect(myDisputes.body.disputes.some((d: { id: string }) => d.id === disputeId)).toBe(true);

    const resolveRes = await support.agent
      .patch(`/api/v1/admin/disputes/${disputeId}`)
      .set("Origin", "http://localhost:3000")
      .set("x-csrf-token", support.csrf)
      .send({
        status: "RESOLVED",
        resolutionNotes: "Coordinated simulated carrier reroute and verified package dispatch.",
      });
    expect(resolveRes.status).toBe(200);
    expect(resolveRes.body.dispute.status).toBe("RESOLVED");

    const buyerNotifs1 = await buyer.agent.get("/api/v1/notifications");
    expect(buyerNotifs1.status).toBe(200);
    expect(
      buyerNotifs1.body.notifications.some(
        (n: { type: string }) => n.type === "DISPUTE_UPDATED",
      ),
    ).toBe(true);
    const initialUnread = buyerNotifs1.body.unreadCount as number;
    expect(initialUnread).toBeGreaterThanOrEqual(1);
    const notifId = buyerNotifs1.body.notifications[0].id as string;

    const readOne = await buyer.agent
      .post(`/api/v1/notifications/${notifId}/read`)
      .set("Origin", "http://localhost:3000")
      .set("x-csrf-token", buyer.csrf)
      .send({});
    expect(readOne.status).toBe(200);

    const buyerNotifs2 = await buyer.agent.get("/api/v1/notifications");
    expect(buyerNotifs2.body.unreadCount).toBe(initialUnread - 1);

    // 6. Dead-letter job requeue via SUPPORT diagnostics
    const deadJob = await db.prisma.job.create({
      data: {
        type: "notification.create",
        status: "DEAD_LETTER",
        attempts: 5,
        maxAttempts: 5,
        lastError: "Simulated transient timeout",
        idempotencyKey: "adm-test-dead-job-1",
        payloadJson: {
          userId: buyer.userId,
          type: "JOB_RECOVERY_TEST",
          title: "Recovered delivery notice",
          body: "Requeued from dead-letter diagnostics.",
          linkPath: `/orders/${parentOrderId}`,
        },
      },
    });

    const requeueRes = await support.agent
      .post(`/api/v1/admin/diagnostics/jobs/${deadJob.id}/requeue`)
      .set("Origin", "http://localhost:3000")
      .set("x-csrf-token", support.csrf)
      .send({});
    expect(requeueRes.status).toBe(200);
    expect(requeueRes.body.job.status).toBe("SUCCEEDED");

    const buyerNotifs3 = await buyer.agent.get("/api/v1/notifications");
    expect(buyerNotifs3.body.unreadCount).toBe(initialUnread);

    const readAll = await buyer.agent
      .post("/api/v1/notifications/read-all")
      .set("Origin", "http://localhost:3000")
      .set("x-csrf-token", buyer.csrf)
      .send({});
    expect(readAll.status).toBe(200);
    expect(readAll.body.markedRead).toBe(initialUnread);

    // 7. Listing moderation & shop suspension hide items from public catalog and notify shop owner
    const beforePub = await request(app).get("/api/v1/public/products?q=Khadi");
    expect(beforePub.body.products.some((p: { id: string }) => p.id === product.id)).toBe(true);

    const remListing = await mod.agent
      .post(`/api/v1/admin/listings/${product.id}/moderate`)
      .set("Origin", "http://localhost:3000")
      .set("x-csrf-token", mod.csrf)
      .send({ moderationStatus: "REMOVED", notes: "Simulated policy test removal" });
    expect(remListing.status).toBe(200);

    const afterRemove = await request(app).get("/api/v1/public/products?q=Khadi");
    expect(afterRemove.body.products.some((p: { id: string }) => p.id === product.id)).toBe(false);

    const suspendShop = await mod.agent
      .post(`/api/v1/admin/shops/${shop.id}/status`)
      .set("Origin", "http://localhost:3000")
      .set("x-csrf-token", mod.csrf)
      .send({ status: "SUSPENDED", reason: "Policy hold test for moderation verification" });
    expect(suspendShop.status).toBe(200);
    expect(suspendShop.body.shop.status).toBe("SUSPENDED");

    const storeWhileSuspended = await request(app).get(`/api/v1/public/stores/${shop.slug}`);
    expect(storeWhileSuspended.status).toBe(404);

    const sellerNotifs = await seller.agent.get("/api/v1/notifications");
    expect(sellerNotifs.status).toBe(200);
    expect(
      sellerNotifs.body.notifications.some(
        (n: { type: string }) => n.type === "SHOP_MODERATION_STATUS",
      ),
    ).toBe(true);

    const reactivateShop = await mod.agent
      .post(`/api/v1/admin/shops/${shop.id}/status`)
      .set("Origin", "http://localhost:3000")
      .set("x-csrf-token", mod.csrf)
      .send({ status: "ACTIVE", reason: "Compliance review completed" });
    expect(reactivateShop.status).toBe(200);
    expect((await request(app).get(`/api/v1/public/stores/${shop.slug}`)).status).toBe(200);

    // 8. SUPER_ADMIN creates a seller plan and inspects platform metrics & audit trail
    const planCreate = await superNoMfa.agent
      .post("/api/v1/admin/plans")
      .set("Origin", "http://localhost:3000")
      .set("x-csrf-token", superNoMfa.csrf)
      .send({
        code: "adm-test-atelier",
        name: "Atelier Pro",
        description: "Extended demo tier for large workshops.",
        monthlyPriceMinor: 199_900,
        maxActiveProducts: 500,
        maxStaffSeats: 25,
        commissionBps: 450,
        isActive: true,
      });
    expect(planCreate.status).toBe(201);
    expect(planCreate.body.plan.code).toBe("adm-test-atelier");

    const reports = await superNoMfa.agent.get("/api/v1/admin/reports");
    expect(reports.status).toBe(200);
    expect(reports.body.metrics.demoGmvMinor).toBeGreaterThanOrEqual(150_000);
    expect(reports.body.metrics.paidOrdersCount).toBeGreaterThanOrEqual(1);

    const modAudit = await mod.agent.get("/api/v1/admin/audit");
    expect(modAudit.status).toBe(200);
    expect(modAudit.body.entries.length).toBeGreaterThanOrEqual(2);
  });
});
