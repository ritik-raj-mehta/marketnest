import crypto from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp, createDefaultAppContext } from "../app.js";
import { parseConfig } from "../config/env.js";
import { createLogger } from "../lib/logger.js";
import { createPrismaDatabase, type DatabaseHandles } from "../lib/prisma.js";
import { validateAndSanitizeRasterUpload } from "../lib/storage.js";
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

async function createUserWithMfa(app: ReturnType<typeof createApp>, email: string, name: string, mfa = true) {
  const agent = request.agent(app);
  const password = "StrongPassword!123";
  await agent
    .post("/api/auth/sign-up/email")
    .set("Origin", "http://localhost:3000")
    .send({ email, name, password, platformRole: "SUPER_ADMIN" }); // attempt mass assignment

  if (mfa) {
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
  return { agent, csrf, userId: me.body.user.id as string, me };
}

describe("Phase 14 Security Regression Suite", () => {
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
    BETTER_AUTH_SECRET: "sec-reg-better-auth-secret-minimum-32-chars",
    CSRF_SECRET: "sec-reg-csrf-secret-minimum-32-characters",
    PAYMENTS_MODE: "simulator",
    RAZORPAY_WEBHOOK_SECRET: "test_webhook_secret_for_sig_checks",
    STORAGE_MODE: "local_dev",
    EMAIL_MODE: "dev_sink",
    AUTH_RATE_LIMIT_MAX: "500",
  });

  let db: DatabaseHandles;
  let app: ReturnType<typeof createApp>;

  async function cleanup() {
    await db.prisma.settlementEntry.deleteMany({ where: { shop: { slug: { startsWith: "sec-reg-" } } } });
    await db.prisma.commissionEntry.deleteMany({ where: { shop: { slug: { startsWith: "sec-reg-" } } } });
    await db.prisma.shipment.deleteMany({ where: { sellerOrder: { shop: { slug: { startsWith: "sec-reg-" } } } } });
    await db.prisma.orderLine.deleteMany({ where: { sellerOrder: { shop: { slug: { startsWith: "sec-reg-" } } } } });
    await db.prisma.sellerOrder.deleteMany({ where: { shop: { slug: { startsWith: "sec-reg-" } } } });
    await db.prisma.parentOrder.deleteMany({ where: { user: { email: { startsWith: "sec-reg-" } } } });
    await db.prisma.checkoutAttempt.deleteMany({ where: { user: { email: { startsWith: "sec-reg-" } } } });
    await db.prisma.shop.deleteMany({ where: { slug: { startsWith: "sec-reg-" } } });
    await db.prisma.user.deleteMany({ where: { email: { startsWith: "sec-reg-" } } });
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

  it("blocks IDOR, role escalation, bad CSRF/Origin, invalid webhook signatures, revoked sessions, unsafe SVG uploads, oversized payloads, and verifies CSP & no-store headers", async () => {
    // 1. Mass-assignment check: sign-up attempting platformRole="SUPER_ADMIN" stays USER
    const sellerA = await createUserWithMfa(app, "sec-reg-sa@example.com", "Seller A", true);
    expect(sellerA.me.body.user.platformRole).toBe("USER");

    const sellerB = await createUserWithMfa(app, "sec-reg-sb@example.com", "Seller B", true);
    const staffUser = await createUserWithMfa(app, "sec-reg-staff@example.com", "Staff A", true);
    const buyer = await createUserWithMfa(app, "sec-reg-buyer@example.com", "=CMD('calc')", false);

    // 2. Private cache headers & CSP security headers verified
    expect(sellerA.me.headers["cache-control"]).toContain("no-store");
    expect(sellerA.me.headers["content-security-policy"]).toContain("default-src 'none'");
    expect(sellerA.me.headers["x-frame-options"]).toBe("DENY");
    expect(sellerA.me.headers["x-content-type-options"]).toBe("nosniff");

    // Seed shopA + product + shopB + formula-injection order line for CSV safety test
    const plan = await db.prisma.plan.findUniqueOrThrow({ where: { code: "starter-free" } });
    const cat = await db.prisma.category.findUniqueOrThrow({ where: { slug: "brass-metalwork" } });

    const { shopA, productA, shopB } = await db.prisma.$transaction(async (tx) => {
      const sA = await tx.shop.create({
        data: {
          slug: "sec-reg-shop-a",
          name: "=HYPERLINK(\"http://evil\",\"ShopA\")",
          status: "ACTIVE",
          ownerId: sellerA.userId,
        },
      });
      const rolesA = await provisionDefaultRolesForShop(tx, sA.id);
      await tx.membership.create({
        data: { shopId: sA.id, userId: sellerA.userId, roleId: rolesA.OWNER!, status: "ACTIVE" },
      });
      await tx.membership.create({
        data: { shopId: sA.id, userId: staffUser.userId, roleId: rolesA.CATALOG_EDITOR!, status: "ACTIVE" },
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

      const pA = await tx.product.create({
        data: {
          shopId: sA.id,
          categoryId: cat.id,
          slug: "sec-reg-xss-item",
          title: "<script>alert('xss')</script> Brass Bowl",
          description: "<img src=x onerror=alert(1)> Hammered brass",
          status: "PUBLISHED",
          moderationStatus: "APPROVED",
        },
      });
      await tx.variant.create({
        data: {
          productId: pA.id,
          shopId: sA.id,
          sku: "SEC-BOWL-01",
          title: "Standard",
          attributesJson: { finish: "Matte" },
          priceMinor: 50_000,
          stockOnHand: 3,
          stockReserved: 0,
        },
      });

      const chk = await tx.checkoutAttempt.create({
        data: {
          userId: buyer.userId,
          idempotencyKey: "sec-reg-chk-1",
          status: "COMPLETED",
          currency: "INR",
          subtotalMinor: 50_000,
          discountMinor: 0,
          shippingMinor: 0,
          totalMinor: 50_000,
          addressSnapshotJson: { fullName: "Buyer" },
          expiresAt: new Date(Date.now() + 600_000),
        },
      });
      const pOrd = await tx.parentOrder.create({
        data: {
          orderNumber: "SEC-ORD-001",
          userId: buyer.userId,
          checkoutAttemptId: chk.id,
          currency: "INR",
          subtotalMinor: 50_000,
          discountMinor: 0,
          shippingMinor: 0,
          totalMinor: 50_000,
          paymentStatus: "PAID",
          addressSnapshotJson: { fullName: "Buyer" },
        },
      });
      const sOrd = await tx.sellerOrder.create({
        data: {
          parentOrderId: pOrd.id,
          shopId: sA.id,
          sellerOrderNumber: "SEC-SO-001",
          currency: "INR",
          subtotalMinor: 50_000,
          discountMinor: 0,
          shippingMinor: 0,
          totalMinor: 50_000,
          fulfilmentStatus: "PENDING_FULFILMENT",
        },
      });
      await tx.settlementEntry.create({
        data: {
          sellerOrderId: sOrd.id,
          shopId: sA.id,
          netMinor: 45_000,
          currency: "INR",
          status: "ACCRUED",
          note: "+SUM(1,2)*=evil",
        },
      });

      const sB = await tx.shop.create({
        data: {
          slug: "sec-reg-shop-b",
          name: "Shop B",
          status: "ACTIVE",
          ownerId: sellerB.userId,
        },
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

      return { shopA: sA, productA: pA, shopB: sB };
    });

    // 3. Cross-shop IDOR: Seller B cannot modify Seller A's product
    const crossEdit = await sellerB.agent
      .patch(`/api/v1/shops/${shopB.id}/products/${productA.id}`)
      .set("Origin", "http://localhost:3000")
      .set("x-csrf-token", sellerB.csrf)
      .send({ title: "Hijacked" });
    expect(crossEdit.status).toBe(404);

    // Seller B cannot access Shop A's route directly
    const crossShopRoute = await sellerB.agent.get(`/api/v1/shops/${shopA.id}/orders`);
    expect(crossShopRoute.status).toBe(403);

    // 4. Staff privilege escalation attempts fail
    const staffUpdateSettings = await staffUser.agent
      .patch(`/api/v1/shops/${shopA.id}/settings`)
      .set("Origin", "http://localhost:3000")
      .set("x-csrf-token", staffUser.csrf)
      .send({ name: "Renamed by Editor" });
    expect(staffUpdateSettings.status).toBe(403);

    const staffEscalateRole = await staffUser.agent
      .post(`/api/v1/shops/${shopA.id}/roles`)
      .set("Origin", "http://localhost:3000")
      .set("x-csrf-token", staffUser.csrf)
      .send({
        name: "Rogue Admin",
        description: "Escalation attempt",
        capabilities: ["billing.manage", "staff.manage"],
        maxRefundLimitMinor: null,
      });
    expect(staffEscalateRole.status).toBe(403);

    // 5. Missing/invalid CSRF token & invalid Origin fail
    const missingCsrf = await buyer.agent
      .post("/api/v1/identity/addresses")
      .set("Origin", "http://localhost:3000")
      .send({
        label: "Home",
        fullName: "Buyer",
        phone: "+91 9811111111",
        line1: "1 Street",
        city: "Pune",
        state: "MH",
        postalCode: "411001",
      });
    expect(missingCsrf.status).toBe(403);
    expect(missingCsrf.body.error.code).toBe("CSRF_INVALID");

    const badOrigin = await buyer.agent
      .post("/api/v1/identity/addresses")
      .set("Origin", "https://evil.example.com")
      .set("x-csrf-token", buyer.csrf)
      .send({});
    expect(badOrigin.status).toBe(403);
    expect(badOrigin.body.error.code).toBe("ORIGIN_FORBIDDEN");

    // 6. Invalid Razorpay webhook signature & non-JSON Content-Type rejected cleanly
    const badWebhookType = await request(app)
      .post("/api/v1/webhooks/razorpay")
      .set("Content-Type", "text/plain")
      .set("x-razorpay-signature", "0".repeat(64))
      .send("raw-text");
    expect(badWebhookType.status).toBe(415);

    const badWebhook = await request(app)
      .post("/api/v1/webhooks/razorpay")
      .set("Content-Type", "application/json")
      .set("x-razorpay-signature", "0".repeat(64))
      .send(JSON.stringify({ event: "payment.captured", payload: {} }));
    expect(badWebhook.status).toBe(400);

    // 7. Malicious SVG / script upload rejected & JPEG/WebP metadata segments stripped cleanly in local_dev mode
    const svgUpload = await sellerA.agent
      .post(`/api/v1/shops/${shopA.id}/products/media/upload`)
      .set("Origin", "http://localhost:3000")
      .set("x-csrf-token", sellerA.csrf)
      .set("Content-Type", "image/png")
      .set("x-filename", "evil.png")
      .send(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'));
    expect(svgUpload.status).toBe(400);

    const exifPayload = Buffer.from("Exif\0\0SecretCameraGPS");
    const exifSeg = Buffer.alloc(4 + exifPayload.length);
    exifSeg[0] = 0xff;
    exifSeg[1] = 0xe1; // APP1 EXIF marker
    exifSeg.writeUInt16BE(2 + exifPayload.length, 2);
    exifPayload.copy(exifSeg, 4);

    const sof0Seg = Buffer.from([0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x64, 0x00, 0x64, 0x01, 0x01, 0x11, 0x00]);
    const sosEoi = Buffer.from([0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0xaa, 0xff, 0xd9]);
    const dirtyJpeg = Buffer.concat([Buffer.from([0xff, 0xd8]), exifSeg, sof0Seg, sosEoi]);
    const sanitizedJpeg = validateAndSanitizeRasterUpload(dirtyJpeg, ".jpg");
    expect(sanitizedJpeg.mimeType).toBe("image/jpeg");
    expect(sanitizedJpeg.width).toBe(100);
    expect(sanitizedJpeg.height).toBe(100);
    expect(sanitizedJpeg.buffer.includes(Buffer.from("SecretCameraGPS"))).toBe(false);

    const validJpgUpload = await sellerA.agent
      .post(`/api/v1/shops/${shopA.id}/products/media/upload`)
      .set("Origin", "http://localhost:3000")
      .set("x-csrf-token", sellerA.csrf)
      .set("Content-Type", "image/jpeg")
      .set("x-filename", "craft-lamp.jpg")
      .send(dirtyJpeg);
    expect(validJpgUpload.status).toBe(201);
    expect(validJpgUpload.body.upload.objectKey).toMatch(/^[^/]+\/[0-9a-f-]+\.jpg$/);

    // 7b. Public search emits durable PG rate-limit headers & email verification logs safely to dev_sink
    const searchRateRes = await request(app).get("/api/v1/public/products?q=Brass");
    expect(searchRateRes.status).toBe(200);
    expect(Number(searchRateRes.headers["x-ratelimit-limit"])).toBeGreaterThanOrEqual(300);

    const verifyEmailRes = await buyer.agent
      .post("/api/auth/send-verification-email")
      .set("Origin", "http://localhost:3000")
      .send({ email: "sec-reg-buyer@example.com", callbackURL: "http://localhost:3000/account" });
    expect(verifyEmailRes.status).toBe(200);
    const outboxRec = await db.prisma.emailOutbox.findFirst({
      where: { toEmail: "sec-reg-buyer@example.com", template: "email_verification" },
      orderBy: { createdAt: "desc" },
    });
    expect(outboxRec?.status).toBe("QUEUED_DEV_SINK");
    expect(outboxRec?.bodyPreview).toContain("redacted");

    // 8. Non-admin access to admin reports CSV denied (403); oversized JSON payload (>256kb) rejected with 413
    const nonAdminCsv = await sellerA.agent.get("/api/v1/admin/reports.csv");
    expect(nonAdminCsv.status).toBe(403);

    const oversized = await sellerA.agent
      .post(`/api/v1/shops/${shopA.id}/roles`)
      .set("Origin", "http://localhost:3000")
      .set("x-csrf-token", sellerA.csrf)
      .send({ junk: "A".repeat(300_000) });
    expect(oversized.status).toBe(413);

    // 9. CSV formula injection characters prefixed cleanly with single quote
    const csvRes = await sellerA.agent.get(`/api/v1/shops/${shopA.id}/reports/settlements.csv`);
    expect(csvRes.status).toBe(200);
    expect(csvRes.text).toContain("'+SUM(1,2)*=evil");

    // 10. Revoked session stops working immediately
    const sessionsRes = await buyer.agent.get("/api/v1/identity/sessions");
    expect(sessionsRes.status).toBe(200);
    const currentSessionId = sessionsRes.body.sessions[0].id as string;

    const revokeRes = await buyer.agent
      .delete(`/api/v1/identity/sessions/${currentSessionId}`)
      .set("Origin", "http://localhost:3000")
      .set("x-csrf-token", buyer.csrf);
    expect(revokeRes.status).toBe(204);

    const afterRevoke = await buyer.agent.get("/api/v1/identity/me");
    expect(afterRevoke.status).toBe(401);
  });
});
