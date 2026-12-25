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

function signWebhook(rawJson: string, secret: string): string {
  return crypto.createHmac("sha256", secret).update(Buffer.from(rawJson, "utf8")).digest("hex");
}

describe("Phase 8 Webhooks, Idempotency, Out-of-Order Safety & Concurrent Refunds", () => {
  const webhookSecret = "webhook-secret-for-test-only-32-chars";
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
    RAZORPAY_WEBHOOK_SECRET: webhookSecret,
    STORAGE_MODE: "seed_only",
    EMAIL_MODE: "dev_sink",
    AUTH_RATE_LIMIT_MAX: "500",
  });

  let db: DatabaseHandles;
  let app: ReturnType<typeof createApp>;

  async function cleanup() {
    await db.prisma.providerEvent.deleteMany({ where: { eventId: { startsWith: "evt_test_" } } });
    await db.prisma.refund.deleteMany({ where: { parentOrder: { user: { email: { startsWith: "pay-test-" } } } } });
    await db.prisma.commissionEntry.deleteMany({ where: { shop: { slug: { startsWith: "pay-test-" } } } });
    await db.prisma.settlementEntry.deleteMany({ where: { shop: { slug: { startsWith: "pay-test-" } } } });
    await db.prisma.shipment.deleteMany({ where: { sellerOrder: { shop: { slug: { startsWith: "pay-test-" } } } } });
    await db.prisma.orderLine.deleteMany({ where: { sellerOrder: { shop: { slug: { startsWith: "pay-test-" } } } } });
    await db.prisma.sellerOrder.deleteMany({ where: { shop: { slug: { startsWith: "pay-test-" } } } });
    await db.prisma.paymentAttempt.deleteMany({ where: { user: { email: { startsWith: "pay-test-" } } } });
    await db.prisma.parentOrder.deleteMany({ where: { user: { email: { startsWith: "pay-test-" } } } });
    await db.prisma.reservation.deleteMany({ where: { shop: { slug: { startsWith: "pay-test-" } } } });
    await db.prisma.checkoutAttempt.deleteMany({ where: { user: { email: { startsWith: "pay-test-" } } } });
    await db.prisma.shop.deleteMany({ where: { slug: { startsWith: "pay-test-" } } });
    await db.prisma.user.deleteMany({ where: { email: { startsWith: "pay-test-" } } });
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

  it("verifies raw-body webhook signatures, deduplicates events, ignores out-of-order stale failures, and blocks concurrent over-refunds", async () => {
    const sellerAgent = request.agent(app);
    const pw = "StrongPassword!123";
    await sellerAgent
      .post("/api/auth/sign-up/email")
      .set("Origin", "http://localhost:3000")
      .send({ email: "pay-test-seller@example.com", name: "Pay Seller", password: pw });
    const en = await sellerAgent
      .post("/api/auth/two-factor/enable")
      .set("Origin", "http://localhost:3000")
      .send({ password: pw });
    await sellerAgent
      .post("/api/auth/two-factor/verify-totp")
      .set("Origin", "http://localhost:3000")
      .send({ code: generateTotpFromUri(en.body.totpURI as string) });
    const sellerCsrf = (await sellerAgent.get("/api/v1/auth/csrf")).body.csrfToken as string;
    const sellerId = (await sellerAgent.get("/api/v1/identity/me")).body.user.id as string;

    const buyerAgent = request.agent(app);
    await buyerAgent
      .post("/api/auth/sign-up/email")
      .set("Origin", "http://localhost:3000")
      .send({ email: "pay-test-buyer@example.com", name: "Pay Buyer", password: pw });
    const buyerCsrf = (await buyerAgent.get("/api/v1/auth/csrf")).body.csrfToken as string;
    const addr = await buyerAgent
      .post("/api/v1/identity/addresses")
      .set("Origin", "http://localhost:3000")
      .set("x-csrf-token", buyerCsrf)
      .send({
        label: "Studio",
        fullName: "Pay Buyer",
        phone: "+91 9822222222",
        line1: "9 Park Street",
        city: "Kolkata",
        state: "West Bengal",
        postalCode: "700016",
        isDefault: true,
      });

    const plan = await db.prisma.plan.findUniqueOrThrow({ where: { code: "starter-free" } });
    const cat = await db.prisma.category.findUniqueOrThrow({ where: { slug: "woodcraft" } });

    const { shop, variant } = await db.prisma.$transaction(async (tx) => {
      const s = await tx.shop.create({
        data: { slug: "pay-test-wood", name: "Pay Wood", status: "ACTIVE", ownerId: sellerId },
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
          categoryId: cat.id,
          slug: "teak-tray",
          title: "Carved Teak Tray",
          description: "Hand-finished teakwood serving tray.",
          status: "PUBLISHED",
          moderationStatus: "APPROVED",
        },
      });
      const v = await tx.variant.create({
        data: {
          productId: prod.id,
          shopId: s.id,
          sku: "PW-TRAY-01",
          title: "Large",
          attributesJson: {},
          priceMinor: 120_000, // ₹1,200.00
          stockOnHand: 5,
          stockReserved: 0,
        },
      });
      return { shop: s, variant: v };
    });

    await buyerAgent
      .post("/api/v1/cart/items")
      .set("Origin", "http://localhost:3000")
      .set("x-csrf-token", buyerCsrf)
      .send({ variantId: variant.id, quantity: 1 });

    const chk = await buyerAgent
      .post("/api/v1/checkout/attempts")
      .set("Origin", "http://localhost:3000")
      .set("x-csrf-token", buyerCsrf)
      .send({
        addressId: addr.body.address.id,
        idempotencyKey: "pay-webhook-chk-001",
      });
    expect(chk.status).toBe(201);
    const paymentAttemptId = chk.body.paymentAttempt.id as string;
    const sellerOrderId = chk.body.parentOrder.sellerOrders[0].id as string;

    // Bind a providerOrderId as if created by Razorpay order API
    await db.prisma.paymentAttempt.update({
      where: { id: paymentAttemptId },
      data: { providerOrderId: "order_test_9911", status: "PENDING_PROVIDER" },
    });

    // 1. Invalid webhook signature rejected
    const captureBody = JSON.stringify({
      event: "payment.captured",
      payload: {
        payment: {
          entity: {
            id: "pay_test_9911",
            order_id: "order_test_9911",
            amount: 120_000,
            currency: "INR",
          },
        },
      },
    });

    const badSig = await request(app)
      .post("/api/v1/webhooks/razorpay")
      .set("Content-Type", "application/json")
      .set("x-razorpay-signature", "bad_signature_000")
      .set("x-razorpay-event-id", "evt_test_001")
      .send(captureBody);
    expect(badSig.status).toBe(400);

    // 2. Valid webhook captures order & persists ProviderEvent
    const goodSig = await request(app)
      .post("/api/v1/webhooks/razorpay")
      .set("Content-Type", "application/json")
      .set("x-razorpay-signature", signWebhook(captureBody, webhookSecret))
      .set("x-razorpay-event-id", "evt_test_001")
      .send(captureBody);
    expect(goodSig.status).toBe(200);
    expect(goodSig.body.processed).toBe(true);

    // 3. Duplicate webhook returns deduplicated=true without re-processing
    const dupSig = await request(app)
      .post("/api/v1/webhooks/razorpay")
      .set("Content-Type", "application/json")
      .set("x-razorpay-signature", signWebhook(captureBody, webhookSecret))
      .set("x-razorpay-event-id", "evt_test_001")
      .send(captureBody);
    expect(dupSig.status).toBe(200);
    expect(dupSig.body.deduplicated).toBe(true);

    // 4. Out-of-order payment.failed arriving later must NOT overwrite CAPTURED state
    const failBody = JSON.stringify({
      event: "payment.failed",
      payload: {
        payment: {
          entity: {
            id: "pay_test_9911",
            order_id: "order_test_9911",
            error_description: "Delayed stale failure",
          },
        },
      },
    });
    const staleFail = await request(app)
      .post("/api/v1/webhooks/razorpay")
      .set("Content-Type", "application/json")
      .set("x-razorpay-signature", signWebhook(failBody, webhookSecret))
      .set("x-razorpay-event-id", "evt_test_002")
      .send(failBody);
    expect(staleFail.status).toBe(200);

    const attemptAfter = await db.prisma.paymentAttempt.findUniqueOrThrow({
      where: { id: paymentAttemptId },
    });
    expect(attemptAfter.status).toBe("CAPTURED");

    // 5. Concurrent over-refund lock: two concurrent ₹800 refunds on a ₹1,200 order -> 1 succeeds (201), 1 conflicts (409)
    const [rf1, rf2] = await Promise.all([
      sellerAgent
        .post(`/api/v1/shops/${shop.id}/orders/${sellerOrderId}/refund`)
        .set("Origin", "http://localhost:3000")
        .set("x-csrf-token", sellerCsrf)
        .send({
          amountMinor: 80_000,
          reason: "Partial damage compensation A",
          idempotencyKey: "rfnd-race-001",
        }),
      sellerAgent
        .post(`/api/v1/shops/${shop.id}/orders/${sellerOrderId}/refund`)
        .set("Origin", "http://localhost:3000")
        .set("x-csrf-token", sellerCsrf)
        .send({
          amountMinor: 80_000,
          reason: "Partial damage compensation B",
          idempotencyKey: "rfnd-race-002",
        }),
    ]);

    expect([rf1.status, rf2.status].sort()).toEqual([201, 409]);

    const orderView = await buyerAgent.get(`/api/v1/orders/${chk.body.parentOrder.id}`);
    expect(orderView.body.order.paymentStatus).toBe("PARTIALLY_REFUNDED");
    expect(orderView.body.order.sellerOrders[0].refundStatus).toBe("PARTIALLY_REFUNDED");
  });
});
