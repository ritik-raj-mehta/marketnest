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

async function createAccount(app: ReturnType<typeof createApp>, email: string, name: string) {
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
  const code = generateTotpFromUri(en.body.totpURI as string);
  await agent
    .post("/api/auth/two-factor/verify-totp")
    .set("Origin", "http://localhost:3000")
    .send({ code });
  const csrf = (await agent.get("/api/v1/auth/csrf")).body.csrfToken as string;
  const me = await agent.get("/api/v1/identity/me");
  return { agent, csrf, userId: me.body.user.id as string };
}

describe("Phase 6 Catalogue, Inventory Ledger, Storage Validation & Storefronts", () => {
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
    await db.prisma.shop.deleteMany({ where: { slug: { startsWith: "cat-test-" } } });
    await db.prisma.user.deleteMany({ where: { email: { startsWith: "cat-test-" } } });
    await ensureDefaultPlans(db.prisma);
    await ensureDefaultCategories(db.prisma);
  });

  afterAll(async () => {
    await db.disconnect();
  });

  it("rejects SVG/HTML payloads disguised as PNG uploads", () => {
    const svgBuf = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    expect(() => validateAndSanitizeRasterUpload(svgBuf, ".png")).toThrow(/SVG and HTML/);
  });

  it("creates products, enforces cross-shop isolation, logs inventory movements, and serves full-text search + storefronts", async () => {
    const sellerA = await createAccount(app, "cat-test-sellera@example.com", "Studio A");
    const sellerB = await createAccount(app, "cat-test-sellerb@example.com", "Studio B");

    const plan = await db.prisma.plan.findUniqueOrThrow({ where: { code: "starter-free" } });
    const category = await db.prisma.category.findUniqueOrThrow({ where: { slug: "ceramics" } });

    const { shopA, shopB } = await db.prisma.$transaction(async (tx) => {
      const sA = await tx.shop.create({
        data: {
          slug: "cat-test-jaipur-clay",
          name: "Jaipur Clay Atelier",
          description: "Hand-thrown blue pottery and terracotta vessels.",
          status: "ACTIVE",
          ownerId: sellerA.userId,
        },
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

      const sB = await tx.shop.create({
        data: {
          slug: "cat-test-other-shop",
          name: "Other Shop",
          status: "ACTIVE",
          ownerId: sellerB.userId,
        },
      });
      const rolesB = await provisionDefaultRolesForShop(tx, sB.id);
      await tx.membership.create({
        data: { shopId: sB.id, userId: sellerB.userId, roleId: rolesB.OWNER!, status: "ACTIVE" },
      });
      return { shopA: sA, shopB: sB };
    });

    const createRes = await sellerA.agent
      .post(`/api/v1/shops/${shopA.id}/products`)
      .set("Origin", "http://localhost:3000")
      .set("x-csrf-token", sellerA.csrf)
      .send({
        title: "Blue Glazed Terracotta Pitcher",
        slug: "blue-glazed-terracotta-pitcher",
        description: "Handcrafted stoneware pitcher kiln-fired with mineral cobalt glaze.",
        categoryId: category.id,
        status: "PUBLISHED",
        media: [{ url: "/seed-media/ceramic-vessel.png", altText: "Terracotta pitcher" }],
        variants: [
          {
            sku: "JCA-PITCHER-1L",
            title: "1 Litre",
            priceMinor: 149_900,
            initialStock: 8,
          },
        ],
      });
    expect(createRes.status).toBe(201);
    const productId = createRes.body.product.id as string;
    const variantId = createRes.body.product.variants[0].id as string;

    // Draft product should NOT appear on public storefront
    const draftRes = await sellerA.agent
      .post(`/api/v1/shops/${shopA.id}/products`)
      .set("Origin", "http://localhost:3000")
      .set("x-csrf-token", sellerA.csrf)
      .send({
        title: "Unpublished Secret Vessel",
        slug: "unpublished-secret-vessel",
        description: "Private draft item not visible publicly.",
        categoryId: category.id,
        status: "DRAFT",
        media: [{ url: "/seed-media/ceramic-vessel.png", altText: "Draft vessel" }],
        variants: [{ sku: "JCA-DRAFT-1", title: "Standard", priceMinor: 99_900, initialStock: 3 }],
      });
    expect(draftRes.status).toBe(201);

    // Seller B cannot mutate Seller A's product
    const crossEdit = await sellerB.agent
      .patch(`/api/v1/shops/${shopA.id}/products/${productId}`)
      .set("Origin", "http://localhost:3000")
      .set("x-csrf-token", sellerB.csrf)
      .send({ title: "Hijacked Title" });
    expect(crossEdit.status).toBe(403);

    // Seller B also cannot modify Seller A's product via Shop B's endpoint
    const crossScopeEdit = await sellerB.agent
      .patch(`/api/v1/shops/${shopB.id}/products/${productId}`)
      .set("Origin", "http://localhost:3000")
      .set("x-csrf-token", sellerB.csrf)
      .send({ title: "Hijacked Title" });
    expect(crossScopeEdit.status).toBe(404);

    // Adjust stock & verify immutable movement ledger
    const adjRes = await sellerA.agent
      .post(`/api/v1/shops/${shopA.id}/inventory/variants/${variantId}/adjust`)
      .set("Origin", "http://localhost:3000")
      .set("x-csrf-token", sellerA.csrf)
      .send({ quantityDelta: -2, note: "Damaged glaze inspection" });
    expect(adjRes.status).toBe(200);
    expect(adjRes.body.variant.stockOnHand).toBe(6);

    const movementsRes = await sellerA.agent.get(`/api/v1/shops/${shopA.id}/inventory/movements`);
    expect(movementsRes.status).toBe(200);
    // 1 initial stock for Pitcher (+8), 1 initial stock for Draft (+3), 1 manual adjustment (-2)
    expect(movementsRes.body.movements).toHaveLength(3);

    // Hosted seed_only upload cleanly disabled
    const uploadRes = await sellerA.agent
      .post(`/api/v1/shops/${shopA.id}/products/media/upload`)
      .set("Origin", "http://localhost:3000")
      .set("x-csrf-token", sellerA.csrf)
      .set("Content-Type", "image/png")
      .set("x-filename", "test.png")
      .send(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    expect(uploadRes.status).toBe(403);

    // Public search via PostgreSQL tsvector & storefront endpoint
    const searchRes = await request(app).get("/api/v1/public/products?q=terracotta&sort=relevance");
    expect(searchRes.status).toBe(200);
    expect(searchRes.body.products.map((p: { id: string }) => p.id)).toContain(productId);
    expect(searchRes.body.products.some((p: { title: string }) => p.title.includes("Secret"))).toBe(false);

    const storeRes = await request(app).get(`/api/v1/public/stores/${shopA.slug}`);
    expect(storeRes.status).toBe(200);
    expect(storeRes.body.store.name).toBe("Jaipur Clay Atelier");
    expect(storeRes.body.products).toHaveLength(1);
  });
});
