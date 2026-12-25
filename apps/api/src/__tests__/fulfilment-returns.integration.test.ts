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

async function createSellerAccount(app: ReturnType<typeof createApp>, email: string, name: string) {
  const agent = request.agent(app);
  const password = "StrongPassword!123";
  await agent
    .post("/api/auth/sign-up/email")
    .set("Origin", "http://localhost:3000")
    .send({ email, name, password });
  const en = await agent
    .post("/api/auth/two-factor/enable")
    .set("Origin", "http://localhost:3000")
    .send({ password });
  await agent
    .post("/api/auth/two-factor/verify-totp")
    .set("Origin", "http://localhost:3000")
    .send({ code: generateTotpFromUri(en.body.totpURI as string) });
  const csrf = (await agent.get("/api/v1/auth/csrf")).body.csrfToken as string;
  const me = await agent.get("/api/v1/identity/me");
  return { agent, csrf, userId: me.body.user.id as string };
}

describe("Phases 9 & 10 Multi-Shop Split Orders, Fulfilment, Returns, Restock, Settlements & Verified Reviews", () => {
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
    await db.prisma.review.deleteMany({ where: { sellerOrder: { shop: { slug: { startsWith: "ful-test-" } } } } });
    await db.prisma.return.deleteMany({ where: { sellerOrder: { shop: { slug: { startsWith: "ful-test-" } } } } });
    await db.prisma.refund.deleteMany({ where: { parentOrder: { user: { email: { startsWith: "ful-test-" } } } } });
    await db.prisma.commissionEntry.deleteMany({ where: { shop: { slug: { startsWith: "ful-test-" } } } });
    await db.prisma.settlementEntry.deleteMany({ where: { shop: { slug: { startsWith: "ful-test-" } } } });
    await db.prisma.shipment.deleteMany({ where: { sellerOrder: { shop: { slug: { startsWith: "ful-test-" } } } } });
    await db.prisma.orderLine.deleteMany({ where: { sellerOrder: { shop: { slug: { startsWith: "ful-test-" } } } } });
    await db.prisma.sellerOrder.deleteMany({ where: { shop: { slug: { startsWith: "ful-test-" } } } });
    await db.prisma.paymentAttempt.deleteMany({ where: { user: { email: { startsWith: "ful-test-" } } } });
    await db.prisma.parentOrder.deleteMany({ where: { user: { email: { startsWith: "ful-test-" } } } });
    await db.prisma.reservation.deleteMany({ where: { shop: { slug: { startsWith: "ful-test-" } } } });
    await db.prisma.checkoutAttempt.deleteMany({ where: { user: { email: { startsWith: "ful-test-" } } } });
    await db.prisma.shop.deleteMany({ where: { slug: { startsWith: "ful-test-" } } });
    await db.prisma.user.deleteMany({ where: { email: { startsWith: "ful-test-" } } });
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

  it("splits multi-shop orders with exact paise allocations, isolates seller views, handles cancellation/return restock & refunds, and restricts reviews to delivered buyers", async () => {
    const sellerA = await createSellerAccount(app, "ful-test-sa@example.com", "Seller A");
    const sellerB = await createSellerAccount(app, "ful-test-sb@example.com", "Seller B");

    const buyerAgent = request.agent(app);
    await buyerAgent
      .post("/api/auth/sign-up/email")
      .set("Origin", "http://localhost:3000")
      .send({ email: "ful-test-buyer@example.com", name: "Ful Buyer", password: "StrongPassword!123" });
    const buyerCsrf = (await buyerAgent.get("/api/v1/auth/csrf")).body.csrfToken as string;
    const addr = await buyerAgent
      .post("/api/v1/identity/addresses")
      .set("Origin", "http://localhost:3000")
      .set("x-csrf-token", buyerCsrf)
      .send({
        label: "Home",
        fullName: "Ful Buyer",
        phone: "+91 9833333333",
        line1: "22 Craft Road",
        city: "Pune",
        state: "Maharashtra",
        postalCode: "411001",
        isDefault: true,
      });

    const plan = await db.prisma.plan.findUniqueOrThrow({ where: { code: "artisan-growth" } });
    const cat = await db.prisma.category.findUniqueOrThrow({ where: { slug: "ceramics" } });

    const setup = await db.prisma.$transaction(async (tx) => {
      const sA = await tx.shop.create({
        data: { slug: "ful-test-shop-a", name: "Clay A", status: "ACTIVE", ownerId: sellerA.userId },
      });
      const rolesA = await provisionDefaultRolesForShop(tx, sA.id);
      await tx.membership.create({
        data: { shopId: sA.id, userId: sellerA.userId, roleId: rolesA.OWNER!, status: "ACTIVE" },
      });
      await tx.subscription.create({
        data: {
          shopId: sA.id,
          planId: plan.id,
          status: "ACTIVE",
          providerMode: "simulator",
          currentPeriodStart: new Date(),
          currentPeriodEnd: new Date(Date.now() + 86_400_000 * 30),
        },
      });
      const prodA = await tx.product.create({
        data: {
          shopId: sA.id,
          categoryId: cat.id,
          slug: "clay-bowl-a",
          title: "Clay Bowl A",
          description: "Hand-thrown stoneware bowl A.",
          status: "PUBLISHED",
          moderationStatus: "APPROVED",
        },
      });
      const varA = await tx.variant.create({
        data: {
          productId: prodA.id,
          shopId: sA.id,
          sku: "FA-01",
          title: "Standard",
          attributesJson: {},
          priceMinor: 75_555, // Odd paise to test Hamilton allocation rounding!
          stockOnHand: 4,
          stockReserved: 0,
        },
      });

      const sB = await tx.shop.create({
        data: { slug: "ful-test-shop-b", name: "Clay B", status: "ACTIVE", ownerId: sellerB.userId },
      });
      const rolesB = await provisionDefaultRolesForShop(tx, sB.id);
      await tx.membership.create({
        data: { shopId: sB.id, userId: sellerB.userId, roleId: rolesB.OWNER!, status: "ACTIVE" },
      });
      await tx.subscription.create({
        data: {
          shopId: sB.id,
          planId: plan.id,
          status: "ACTIVE",
          providerMode: "simulator",
          currentPeriodStart: new Date(),
          currentPeriodEnd: new Date(Date.now() + 86_400_000 * 30),
        },
      });
      const prodB = await tx.product.create({
        data: {
          shopId: sB.id,
          categoryId: cat.id,
          slug: "clay-mug-b",
          title: "Clay Mug B",
          description: "Hand-thrown stoneware mug B.",
          status: "PUBLISHED",
          moderationStatus: "APPROVED",
        },
      });
      const varB = await tx.variant.create({
        data: {
          productId: prodB.id,
          shopId: sB.id,
          sku: "FB-01",
          title: "Standard",
          attributesJson: {},
          priceMinor: 111_111, // Odd paise + >= 999 free shipping
          stockOnHand: 5,
          stockReserved: 0,
        },
      });

      return { sA, sB, prodA, prodB, varA, varB };
    });

    // Multi-shop cart checkout with CRAFT10 coupon
    await buyerAgent
      .post("/api/v1/cart/items")
      .set("Origin", "http://localhost:3000")
      .set("x-csrf-token", buyerCsrf)
      .send({ variantId: setup.varA.id, quantity: 1 });
    await buyerAgent
      .post("/api/v1/cart/items")
      .set("Origin", "http://localhost:3000")
      .set("x-csrf-token", buyerCsrf)
      .send({ variantId: setup.varB.id, quantity: 1 });

    const chk = await buyerAgent
      .post("/api/v1/checkout/attempts")
      .set("Origin", "http://localhost:3000")
      .set("x-csrf-token", buyerCsrf)
      .send({
        addressId: addr.body.address.id,
        idempotencyKey: "multi-shop-chk-001",
        couponCode: "CRAFT10",
      });
    expect(chk.status).toBe(201);

    const parentOrder = chk.body.parentOrder;
    expect(parentOrder.sellerOrders).toHaveLength(2);
    // Exact allocation invariant: sum(SellerOrder.totalMinor) === ParentOrder.totalMinor
    const childSum = (parentOrder.sellerOrders as Array<{ totalMinor: number }>).reduce(
      (sum, so) => sum + so.totalMinor,
      0,
    );
    expect(childSum).toBe(parentOrder.totalMinor);

    // Pay via simulator
    const payRes = await buyerAgent
      .post(`/api/v1/checkout/attempts/${chk.body.checkoutAttempt.id}/simulate-pay`)
      .set("Origin", "http://localhost:3000")
      .set("x-csrf-token", buyerCsrf)
      .send({ outcome: "SUCCEED" });
    expect(payRes.status).toBe(200);

    // Each seller only sees their own SellerOrder
    const ordersA = await sellerA.agent.get(`/api/v1/shops/${setup.sA.id}/orders`);
    const ordersB = await sellerB.agent.get(`/api/v1/shops/${setup.sB.id}/orders`);
    expect(ordersA.body.orders).toHaveLength(1);
    expect(ordersB.body.orders).toHaveLength(1);
    const soA = ordersA.body.orders[0];
    const soB = ordersB.body.orders[0];

    // Seller A cannot update Seller B's order
    const crossFulfil = await sellerA.agent
      .patch(`/api/v1/shops/${setup.sA.id}/orders/${soB.id}/fulfilment`)
      .set("Origin", "http://localhost:3000")
      .set("x-csrf-token", sellerA.csrf)
      .send({ nextStatus: "PACKED" });
    expect(crossFulfil.status).toBe(404);

    // Customer cancels Shop A's SellerOrder before shipping -> partial refund & stock restored for Shop A only!
    const cancelA = await buyerAgent
      .post(`/api/v1/orders/${parentOrder.id}/seller-orders/${soA.id}/cancel`)
      .set("Origin", "http://localhost:3000")
      .set("x-csrf-token", buyerCsrf)
      .send({ reason: "Changed my mind on bowl" });
    expect(cancelA.status).toBe(200);
    expect(cancelA.body.sellerOrder.fulfilmentStatus).toBe("CANCELED");
    expect(cancelA.body.refund.status).toBe("SUCCEEDED");

    const varAAfterCancel = await db.prisma.variant.findUniqueOrThrow({ where: { id: setup.varA.id } });
    expect(varAAfterCancel.stockOnHand).toBe(4); // Restored!

    // Invalid jump PENDING_FULFILMENT -> DELIVERED rejected cleanly (409)
    const badJump = await sellerB.agent
      .patch(`/api/v1/shops/${setup.sB.id}/orders/${soB.id}/fulfilment`)
      .set("Origin", "http://localhost:3000")
      .set("x-csrf-token", sellerB.csrf)
      .send({ nextStatus: "DELIVERED" });
    expect(badJump.status).toBe(409);

    // Seller B cannot review before delivery, and buyer cannot leave review before delivery
    const earlyReview = await buyerAgent
      .post(`/api/v1/orders/seller-orders/${soB.id}/reviews`)
      .set("Origin", "http://localhost:3000")
      .set("x-csrf-token", buyerCsrf)
      .send({
        productId: setup.prodB.id,
        rating: 5,
        title: "Premature review",
        body: "Trying to review before delivery should fail.",
      });
    expect(earlyReview.status).toBe(403);

    // Seller B packs -> ships -> delivers
    for (const nextStatus of ["PACKED", "SHIPPED", "DELIVERED"] as const) {
      const stepRes = await sellerB.agent
        .patch(`/api/v1/shops/${setup.sB.id}/orders/${soB.id}/fulfilment`)
        .set("Origin", "http://localhost:3000")
        .set("x-csrf-token", sellerB.csrf)
        .send({ nextStatus });
      expect(stepRes.status).toBe(200);
    }

    // Verified buyer review succeeds after delivery!
    const validReview = await buyerAgent
      .post(`/api/v1/orders/seller-orders/${soB.id}/reviews`)
      .set("Origin", "http://localhost:3000")
      .set("x-csrf-token", buyerCsrf)
      .send({
        productId: setup.prodB.id,
        rating: 5,
        title: "Lovely stoneware glaze",
        body: "Arrived safely in sturdy packaging and holds heat nicely.",
      });
    expect(validReview.status).toBe(201);

    // Buyer requests return on Shop B -> Seller B approves with restock & refund
    const retReq = await buyerAgent
      .post("/api/v1/returns")
      .set("Origin", "http://localhost:3000")
      .set("x-csrf-token", buyerCsrf)
      .send({
        sellerOrderId: soB.id,
        orderLineId: soB.lines[0].id,
        quantity: 1,
        reason: "Size slightly smaller than expected",
      });
    expect(retReq.status).toBe(201);

    const retReview = await sellerB.agent
      .post(`/api/v1/shops/${setup.sB.id}/returns/${retReq.body.returnRequest.id}/review`)
      .set("Origin", "http://localhost:3000")
      .set("x-csrf-token", sellerB.csrf)
      .send({
        decision: "APPROVE",
        restockItems: true,
        reviewNotes: "Accepted intact return",
        issueRefundNow: true,
      });
    expect(retReview.status).toBe(200);
    expect(retReview.body.returnRequest.status).toBe("REFUNDED");
    expect(retReview.body.refund.status).toBe("SUCCEEDED");

    const varBAfterReturn = await db.prisma.variant.findUniqueOrThrow({ where: { id: setup.varB.id } });
    expect(varBAfterReturn.stockOnHand).toBe(5); // Restocked!

    // Settlements & safe CSV export
    const settJson = await sellerB.agent.get(`/api/v1/shops/${setup.sB.id}/reports/settlements`);
    expect(settJson.status).toBe(200);
    const settCsv = await sellerB.agent.get(`/api/v1/shops/${setup.sB.id}/reports/settlements.csv`);
    expect(settCsv.status).toBe(200);
    expect(settCsv.headers["content-type"]).toContain("text/csv");
  });
});
