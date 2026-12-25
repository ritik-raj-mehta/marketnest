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

async function createBuyer(app: ReturnType<typeof createApp>, email: string, name: string) {
  const agent = request.agent(app);
  const password = "StrongPassword!123";
  await agent
    .post("/api/auth/sign-up/email")
    .set("Origin", "http://localhost:3000")
    .send({ email, name, password });
  const csrf = (await agent.get("/api/v1/auth/csrf")).body.csrfToken as string;
  const me = await agent.get("/api/v1/identity/me");
  const addr = await agent
    .post("/api/v1/identity/addresses")
    .set("Origin", "http://localhost:3000")
    .set("x-csrf-token", csrf)
    .send({
      label: "Home",
      fullName: name,
      phone: "+91 9811111111",
      line1: "12 MG Road",
      city: "Bengaluru",
      state: "Karnataka",
      postalCode: "560001",
      isDefault: true,
    });
  return {
    agent,
    csrf,
    userId: me.body.user.id as string,
    addressId: addr.body.address.id as string,
  };
}

describe("Phase 7 Cart, Concurrent Final-Unit Reservations, Idempotency & Late Payment Exception", () => {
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

  async function cleanFixtures() {
    await db.prisma.return.deleteMany({ where: { sellerOrder: { shop: { slug: { startsWith: "chk-test-" } } } } });
    await db.prisma.refund.deleteMany({ where: { parentOrder: { user: { email: { startsWith: "chk-test-" } } } } });
    await db.prisma.commissionEntry.deleteMany({ where: { shop: { slug: { startsWith: "chk-test-" } } } });
    await db.prisma.settlementEntry.deleteMany({ where: { shop: { slug: { startsWith: "chk-test-" } } } });
    await db.prisma.shipment.deleteMany({ where: { sellerOrder: { shop: { slug: { startsWith: "chk-test-" } } } } });
    await db.prisma.orderLine.deleteMany({ where: { sellerOrder: { shop: { slug: { startsWith: "chk-test-" } } } } });
    await db.prisma.sellerOrder.deleteMany({ where: { shop: { slug: { startsWith: "chk-test-" } } } });
    await db.prisma.paymentAttempt.deleteMany({ where: { user: { email: { startsWith: "chk-test-" } } } });
    await db.prisma.parentOrder.deleteMany({ where: { user: { email: { startsWith: "chk-test-" } } } });
    await db.prisma.reservation.deleteMany({ where: { shop: { slug: { startsWith: "chk-test-" } } } });
    await db.prisma.checkoutAttempt.deleteMany({ where: { user: { email: { startsWith: "chk-test-" } } } });
    await db.prisma.shop.deleteMany({ where: { slug: { startsWith: "chk-test-" } } });
    await db.prisma.user.deleteMany({ where: { email: { startsWith: "chk-test-" } } });
  }

  beforeAll(async () => {
    db = createPrismaDatabase(config.DATABASE_URL, 5);
    app = createApp(createDefaultAppContext(config, db, createLogger("error"), () => false));
    await cleanFixtures();
    await ensureDefaultPlans(db.prisma);
    await ensureDefaultCategories(db.prisma);
  });

  afterAll(async () => {
    await db.disconnect();
  });

  it("prevents concurrent oversell on final unit, enforces idempotency, isolates orders, and routes late post-expiry payment to safe refund", async () => {
    // Create seller with MFA + active shop + 1-unit variant
    const sellerAgent = request.agent(app);
    const pw = "StrongPassword!123";
    await sellerAgent
      .post("/api/auth/sign-up/email")
      .set("Origin", "http://localhost:3000")
      .send({ email: "chk-test-seller@example.com", name: "Checkout Seller", password: pw });
    const en = await sellerAgent
      .post("/api/auth/two-factor/enable")
      .set("Origin", "http://localhost:3000")
      .send({ password: pw });
    await sellerAgent
      .post("/api/auth/two-factor/verify-totp")
      .set("Origin", "http://localhost:3000")
      .send({ code: generateTotpFromUri(en.body.totpURI as string) });
    const sellerId = (await sellerAgent.get("/api/v1/identity/me")).body.user.id as string;

    const plan = await db.prisma.plan.findUniqueOrThrow({ where: { code: "starter-free" } });
    const category = await db.prisma.category.findUniqueOrThrow({ where: { slug: "brass-metalwork" } });

    const { shop, variant } = await db.prisma.$transaction(async (tx) => {
      const s = await tx.shop.create({
        data: {
          slug: "chk-test-brass-house",
          name: "Brass House",
          status: "ACTIVE",
          ownerId: sellerId,
        },
      });
      const roles = await provisionDefaultRolesForShop(tx, s.id);
      await tx.membership.create({
        data: { shopId: s.id, userId: sellerId, roleId: roles.OWNER!, status: "ACTIVE" },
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
      const prod = await tx.product.create({
        data: {
          shopId: s.id,
          categoryId: category.id,
          slug: "heirloom-brass-lamp",
          title: "Heirloom Brass Lamp",
          description: "Limited edition single-piece hand-cast brass lamp.",
          status: "PUBLISHED",
          moderationStatus: "APPROVED",
        },
      });
      const v = await tx.variant.create({
        data: {
          productId: prod.id,
          shopId: s.id,
          sku: "BH-LAMP-01",
          title: "Antique Finish",
          attributesJson: { finish: "Antique" },
          priceMinor: 120_000, // ₹1,200 (eligible for free shipping & WELCOME100)
          stockOnHand: 1,
          stockReserved: 0,
        },
      });
      return { shop: s, variant: v };
    });

    const buyer1 = await createBuyer(app, "chk-test-buyer1@example.com", "Buyer One");
    const buyer2 = await createBuyer(app, "chk-test-buyer2@example.com", "Buyer Two");

    // Both buyers add the final unit to their cart before checkout
    expect(
      (
        await buyer1.agent
          .post("/api/v1/cart/items")
          .set("Origin", "http://localhost:3000")
          .set("x-csrf-token", buyer1.csrf)
          .send({ variantId: variant.id, quantity: 1 })
      ).status,
    ).toBe(201);

    expect(
      (
        await buyer2.agent
          .post("/api/v1/cart/items")
          .set("Origin", "http://localhost:3000")
          .set("x-csrf-token", buyer2.csrf)
          .send({ variantId: variant.id, quantity: 1 })
      ).status,
    ).toBe(201);

    // Concurrent final-unit checkout race!
    const [res1, res2] = await Promise.all([
      buyer1.agent
        .post("/api/v1/checkout/attempts")
        .set("Origin", "http://localhost:3000")
        .set("x-csrf-token", buyer1.csrf)
        .send({
          addressId: buyer1.addressId,
          idempotencyKey: "race-buyer1-001",
          couponCode: "WELCOME100",
        }),
      buyer2.agent
        .post("/api/v1/checkout/attempts")
        .set("Origin", "http://localhost:3000")
        .set("x-csrf-token", buyer2.csrf)
        .send({
          addressId: buyer2.addressId,
          idempotencyKey: "race-buyer2-001",
          couponCode: "WELCOME100",
        }),
    ]);

    const statuses = [res1.status, res2.status].sort();
    expect(statuses).toEqual([201, 409]);

    const winner = res1.status === 201 ? { buyer: buyer1, body: res1.body, key: "race-buyer1-001" } : { buyer: buyer2, body: res2.body, key: "race-buyer2-001" };
    const loser = res1.status === 409 ? buyer1 : buyer2;

    expect(winner.body.parentOrder.totalMinor).toBe(110_000); // ₹1,200 - ₹100 coupon + ₹0 shipping

    // Duplicate-click idempotency returns existing checkout without double-reserving
    const replay = await winner.buyer.agent
      .post("/api/v1/checkout/attempts")
      .set("Origin", "http://localhost:3000")
      .set("x-csrf-token", winner.buyer.csrf)
      .send({
        addressId: winner.buyer.addressId,
        idempotencyKey: winner.key,
      });
    expect(replay.status).toBe(200);
    expect(replay.body.idempotentReplay).toBe(true);

    // Cross-customer order isolation check (IDOR)
    const idorOrder = await loser.agent.get(`/api/v1/orders/${winner.body.parentOrder.id}`);
    expect(idorOrder.status).toBe(404);

    // Simulate winner's reservation expiring BEFORE payment arrives, and loser grabbing the unit!
    await db.prisma.reservation.updateMany({
      where: { checkoutAttemptId: winner.body.checkoutAttempt.id },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });
    await db.prisma.checkoutAttempt.update({
      where: { id: winner.body.checkoutAttempt.id },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });

    // Loser retries checkout now that winner's reservation expired -> succeeds by reclaiming expired reservation!
    const loserReclaim = await loser.agent
      .post("/api/v1/checkout/attempts")
      .set("Origin", "http://localhost:3000")
      .set("x-csrf-token", loser.csrf)
      .send({
        addressId: loser.addressId,
        idempotencyKey: "reclaim-loser-002",
      });
    expect(loserReclaim.status).toBe(201);

    // Loser completes payment -> stockOnHand becomes 0
    const loserPay = await loser.agent
      .post(`/api/v1/checkout/attempts/${loserReclaim.body.checkoutAttempt.id}/simulate-pay`)
      .set("Origin", "http://localhost:3000")
      .set("x-csrf-token", loser.csrf)
      .send({ outcome: "SUCCEED" });
    expect(loserPay.status).toBe(200);
    expect(loserPay.body.outcomeStatus).toBe("PAID");

    // Now winner's late payment arrives after stock was legitimately claimed -> safe exception/refund flow!
    const winnerLatePay = await winner.buyer.agent
      .post(`/api/v1/checkout/attempts/${winner.body.checkoutAttempt.id}/simulate-pay`)
      .set("Origin", "http://localhost:3000")
      .set("x-csrf-token", winner.buyer.csrf)
      .send({ outcome: "LATE_AFTER_EXPIRY" });
    expect(winnerLatePay.status).toBe(200);
    expect(winnerLatePay.body.outcomeStatus).toBe("LATE_EXCEPTION_REFUND_REQUIRED");
    expect(winnerLatePay.body.order.paymentStatus).toBe("PAYMENT_EXCEPTION_REFUND_PENDING");
    expect(winnerLatePay.body.order.refunds).toHaveLength(1);

    const finalVariant = await db.prisma.variant.findUniqueOrThrow({ where: { id: variant.id } });
    expect(finalVariant.stockOnHand).toBe(0);
    expect(finalVariant.stockReserved).toBe(0);
    expect(shop.id).toBeTruthy();
  });
});
