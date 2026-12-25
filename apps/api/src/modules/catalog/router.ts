import {
  moneyMinorSchema,
  paginationQuerySchema,
  skuSchema,
  slugSchema,
} from "@marketnest/contracts";
import type { Prisma, PrismaClient } from "@prisma/client";
import express, { Router } from "express";
import { z } from "zod";
import { AppError } from "../../lib/errors.js";
import type { StorageAdapter } from "../../lib/storage.js";
import { recordAuditEntry } from "../audit/service.js";
import { requireShopCapability } from "../permissions/service.js";
import { assertShopSellingAllowed } from "../subscriptions/service.js";
import { COMMITTED_SEED_MEDIA, ensureDefaultCategories } from "./service.js";

const safeMediaUrlSchema = z
  .string()
  .trim()
  .min(5)
  .max(300)
  .refine(
    (u) => u.startsWith("/seed-media/") || u.startsWith("/api/v1/public/dev-uploads/"),
    "Media URL must reference committed /seed-media/ assets or verified dev uploads",
  );

const variantInputSchema = z.object({
  sku: skuSchema,
  title: z.string().trim().min(1).max(80),
  attributes: z.record(z.string(), z.string().max(60)).optional().default({}),
  priceMinor: moneyMinorSchema.refine((v) => v >= 100, "Price must be at least ₹1.00 (100 paise)"),
  compareAtPriceMinor: moneyMinorSchema.optional().nullable(),
  initialStock: z.number().int().min(0).max(100_000),
});

const createProductSchema = z.object({
  title: z.string().trim().min(3).max(140),
  slug: slugSchema,
  description: z.string().trim().min(10).max(4000),
  categoryId: z.string().trim().min(1),
  status: z.enum(["DRAFT", "PUBLISHED"]).default("DRAFT"),
  media: z
    .array(
      z.object({
        url: safeMediaUrlSchema,
        altText: z.string().trim().min(2).max(160),
      }),
    )
    .min(1)
    .max(6),
  variants: z.array(variantInputSchema).min(1).max(10),
});

const updateProductSchema = z.object({
  title: z.string().trim().min(3).max(140).optional(),
  description: z.string().trim().min(10).max(4000).optional(),
  categoryId: z.string().trim().min(1).optional(),
  status: z.enum(["DRAFT", "PUBLISHED"]).optional(),
});

const addVariantSchema = variantInputSchema;

export function createSellerCatalogRouter(prisma: PrismaClient, storage: StorageAdapter): Router {
  const router = Router({ mergeParams: true });

  router.get(
    "/",
    requireShopCapability(prisma, "products.read"),
    async (req, res, next) => {
      try {
        const query = paginationQuerySchema.parse(req.query);
        const shopId = req.shopAccess!.shop.id;
        const [products, total] = await Promise.all([
          prisma.product.findMany({
            where: { shopId },
            include: {
              category: { select: { id: true, slug: true, name: true } },
              variants: { orderBy: { createdAt: "asc" } },
              media: { orderBy: { sortOrder: "asc" } },
            },
            orderBy: { updatedAt: "desc" },
            skip: (query.page - 1) * query.limit,
            take: query.limit,
          }),
          prisma.product.count({ where: { shopId } }),
        ]);

        res.json({ products, page: query.page, limit: query.limit, total });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    "/",
    requireShopCapability(prisma, "products.create"),
    async (req, res, next) => {
      try {
        const input = createProductSchema.parse(req.body);
        const shopId = req.shopAccess!.shop.id;
        const actorId = req.auth!.user.id;

        const subscription = await assertShopSellingAllowed(prisma, shopId);

        const product = await prisma.$transaction(async (tx) => {
          const activeProductCount = await tx.product.count({
            where: { shopId, status: { not: "ARCHIVED" } },
          });
          if (activeProductCount >= subscription.plan.maxActiveProducts) {
            throw new AppError(
              "SUBSCRIPTION_RESTRICTED",
              `Current plan "${subscription.plan.name}" allows up to ${subscription.plan.maxActiveProducts} non-archived products`,
            );
          }

          const category = await tx.category.findUnique({ where: { id: input.categoryId } });
          if (!category) {
            throw new AppError("NOT_FOUND", "Category not found");
          }

          const existingSlug = await tx.product.findUnique({
            where: { shopId_slug: { shopId, slug: input.slug } },
          });
          if (existingSlug) {
            throw new AppError("CONFLICT", `Product slug "${input.slug}" already exists in this shop`);
          }

          const created = await tx.product.create({
            data: {
              shopId,
              categoryId: category.id,
              slug: input.slug,
              title: input.title,
              description: input.description,
              status: input.status,
              moderationStatus: "APPROVED",
            },
          });

          await tx.productMedia.createMany({
            data: input.media.map((m, idx) => ({
              productId: created.id,
              shopId,
              url: m.url,
              altText: m.altText,
              sortOrder: idx,
              storageMode: storage.mode,
            })),
          });

          for (const v of input.variants) {
            const existingSku = await tx.variant.findUnique({
              where: { shopId_sku: { shopId, sku: v.sku } },
            });
            if (existingSku) {
              throw new AppError("CONFLICT", `SKU "${v.sku}" already exists in this shop`);
            }

            const variant = await tx.variant.create({
              data: {
                productId: created.id,
                shopId,
                sku: v.sku,
                title: v.title,
                attributesJson: v.attributes as Prisma.InputJsonValue,
                priceMinor: v.priceMinor,
                compareAtPriceMinor: v.compareAtPriceMinor ?? null,
                currency: "INR",
                stockOnHand: v.initialStock,
                stockReserved: 0,
              },
            });

            if (v.initialStock > 0) {
              await tx.inventoryMovement.create({
                data: {
                  shopId,
                  variantId: variant.id,
                  kind: "INITIAL_STOCK",
                  quantityDelta: v.initialStock,
                  reservedDelta: 0,
                  referenceType: "Product",
                  referenceId: created.id,
                  actorUserId: actorId,
                  note: "Initial product stock",
                },
              });
            }
          }

          await recordAuditEntry(tx, {
            actorUserId: actorId,
            scopeType: "SHOP",
            shopId,
            action: "catalog.product_created",
            targetType: "Product",
            targetId: created.id,
            metadata: { slug: created.slug, status: created.status },
            requestId: req.requestId,
            ipAddress: req.ip,
          });

          return tx.product.findUniqueOrThrow({
            where: { id: created.id },
            include: { variants: true, media: true, category: true },
          });
        });

        res.status(201).json({ product });
      } catch (err) {
        next(err);
      }
    },
  );

  router.patch(
    "/:productId",
    requireShopCapability(prisma, "products.update"),
    async (req, res, next) => {
      try {
        const productId = String(req.params.productId || "");
        const input = updateProductSchema.parse(req.body);
        const shopId = req.shopAccess!.shop.id;

        if (input.status === "PUBLISHED") {
          await assertShopSellingAllowed(prisma, shopId);
        }

        const updated = await prisma.$transaction(async (tx) => {
          const existing = await tx.product.findFirst({
            where: { id: productId, shopId },
          });
          if (!existing) {
            throw new AppError("NOT_FOUND", "Product not found in this shop");
          }
          if (existing.moderationStatus === "REMOVED" && input.status === "PUBLISHED") {
            throw new AppError("FORBIDDEN", "Removed product cannot be published");
          }

          const saved = await tx.product.update({
            where: { id: existing.id },
            data: {
              ...(input.title !== undefined ? { title: input.title } : {}),
              ...(input.description !== undefined ? { description: input.description } : {}),
              ...(input.categoryId !== undefined ? { categoryId: input.categoryId } : {}),
              ...(input.status !== undefined ? { status: input.status } : {}),
            },
            include: { variants: true, media: true, category: true },
          });

          await recordAuditEntry(tx, {
            actorUserId: req.auth!.user.id,
            scopeType: "SHOP",
            shopId,
            action: "catalog.product_updated",
            targetType: "Product",
            targetId: saved.id,
            metadata: { fields: Object.keys(input) },
            requestId: req.requestId,
            ipAddress: req.ip,
          });

          return saved;
        });

        res.json({ product: updated });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    "/:productId/archive",
    requireShopCapability(prisma, "products.archive"),
    async (req, res, next) => {
      try {
        const productId = String(req.params.productId || "");
        const shopId = req.shopAccess!.shop.id;

        const archived = await prisma.$transaction(async (tx) => {
          const existing = await tx.product.findFirst({
            where: { id: productId, shopId },
          });
          if (!existing) {
            throw new AppError("NOT_FOUND", "Product not found in this shop");
          }
          const saved = await tx.product.update({
            where: { id: existing.id },
            data: { status: "ARCHIVED" },
          });
          await recordAuditEntry(tx, {
            actorUserId: req.auth!.user.id,
            scopeType: "SHOP",
            shopId,
            action: "catalog.product_archived",
            targetType: "Product",
            targetId: saved.id,
            requestId: req.requestId,
            ipAddress: req.ip,
          });
          return saved;
        });

        res.json({ product: archived });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    "/:productId/variants",
    requireShopCapability(prisma, "products.update"),
    async (req, res, next) => {
      try {
        const productId = String(req.params.productId || "");
        const input = addVariantSchema.parse(req.body);
        const shopId = req.shopAccess!.shop.id;
        const actorId = req.auth!.user.id;

        const variant = await prisma.$transaction(async (tx) => {
          const product = await tx.product.findFirst({ where: { id: productId, shopId } });
          if (!product) {
            throw new AppError("NOT_FOUND", "Product not found in this shop");
          }
          const dupSku = await tx.variant.findUnique({
            where: { shopId_sku: { shopId, sku: input.sku } },
          });
          if (dupSku) {
            throw new AppError("CONFLICT", `SKU "${input.sku}" already exists in this shop`);
          }

          const created = await tx.variant.create({
            data: {
              productId: product.id,
              shopId,
              sku: input.sku,
              title: input.title,
              attributesJson: input.attributes as Prisma.InputJsonValue,
              priceMinor: input.priceMinor,
              compareAtPriceMinor: input.compareAtPriceMinor ?? null,
              currency: "INR",
              stockOnHand: input.initialStock,
              stockReserved: 0,
            },
          });

          if (input.initialStock > 0) {
            await tx.inventoryMovement.create({
              data: {
                shopId,
                variantId: created.id,
                kind: "INITIAL_STOCK",
                quantityDelta: input.initialStock,
                reservedDelta: 0,
                referenceType: "Variant",
                referenceId: created.id,
                actorUserId: actorId,
                note: "Variant initial stock",
              },
            });
          }
          return created;
        });

        res.status(201).json({ variant });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    "/media/upload",
    requireShopCapability(prisma, "products.update"),
    express.raw({
      type: [
        "image/png",
        "image/jpeg",
        "image/webp",
        "image/svg+xml",
        "text/html",
        "application/octet-stream",
      ],
      limit: "2mb",
    }),
    async (req, res, next) => {
      try {
        const filename = String(req.header("x-filename") || "upload.png");
        const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        const result = await storage.saveProductImage(req.shopAccess!.shop.id, buf, filename);
        res.status(201).json({ upload: result });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}

const publicSearchSchema = paginationQuerySchema.extend({
  q: z.string().trim().max(120).optional().default(""),
  category: slugSchema.optional(),
  shop: slugSchema.optional(),
  minPriceMinor: z.coerce.number().int().min(0).max(1_000_000_000).optional(),
  maxPriceMinor: z.coerce.number().int().min(0).max(1_000_000_000).optional(),
  sort: z.enum(["relevance", "newest", "price_asc", "price_desc"]).default("newest"),
});

export function createPublicCatalogRouter(prisma: PrismaClient): Router {
  const router = Router();

  router.get("/categories", async (_req, res, next) => {
    try {
      await ensureDefaultCategories(prisma);
      const categories = await prisma.category.findMany({
        orderBy: { name: "asc" },
      });
      res.json({ categories });
    } catch (err) {
      next(err);
    }
  });

  router.get("/seed-media", (_req, res) => {
    res.json({ media: COMMITTED_SEED_MEDIA });
  });

  router.get("/products", async (req, res, next) => {
    try {
      const query = publicSearchSchema.parse(req.query);
      const offset = (query.page - 1) * query.limit;

      let matchedIds: string[] | null = null;
      if (query.q.length > 0) {
        const rows = await prisma.$queryRaw<Array<{ id: string }>>`
          SELECT p."id"
          FROM products p
          JOIN shops s ON p."shopId" = s."id"
          JOIN categories c ON p."categoryId" = c."id"
          WHERE p."status" = 'PUBLISHED'
            AND p."moderationStatus" = 'APPROVED'
            AND s."status" = 'ACTIVE'
            AND (
              p."searchVector" @@ websearch_to_tsquery('english', ${query.q})
              OR p."title" ILIKE ${"%" + query.q + "%"}
              OR s."name" ILIKE ${"%" + query.q + "%"}
              OR c."name" ILIKE ${"%" + query.q + "%"}
            )
          ORDER BY ts_rank(p."searchVector", websearch_to_tsquery('english', ${query.q})) DESC, p."createdAt" DESC
          LIMIT 250
        `;
        matchedIds = rows.map((r) => r.id);
        if (matchedIds.length === 0) {
          res.json({ products: [], page: query.page, limit: query.limit, total: 0 });
          return;
        }
      }

      const variantFilter: Prisma.VariantWhereInput = {
        isActive: true,
        ...(query.minPriceMinor !== undefined ? { priceMinor: { gte: query.minPriceMinor } } : {}),
        ...(query.maxPriceMinor !== undefined ? { priceMinor: { lte: query.maxPriceMinor } } : {}),
      };

      const where: Prisma.ProductWhereInput = {
        status: "PUBLISHED",
        moderationStatus: "APPROVED",
        shop: { status: "ACTIVE", ...(query.shop ? { slug: query.shop } : {}) },
        ...(query.category ? { category: { slug: query.category } } : {}),
        ...(matchedIds ? { id: { in: matchedIds } } : {}),
        variants: { some: variantFilter },
      };

      const [rawProducts, total] = await Promise.all([
        prisma.product.findMany({
          where,
          include: {
            shop: { select: { id: true, slug: true, name: true, logoUrl: true } },
            category: { select: { id: true, slug: true, name: true } },
            media: { orderBy: { sortOrder: "asc" }, take: 2 },
            variants: {
              where: { isActive: true },
              select: {
                id: true,
                sku: true,
                title: true,
                priceMinor: true,
                compareAtPriceMinor: true,
                currency: true,
                stockOnHand: true,
                stockReserved: true,
              },
              orderBy: { priceMinor: "asc" },
            },
          },
          orderBy: query.sort === "newest" ? { createdAt: "desc" } : { updatedAt: "desc" },
          skip: query.sort === "price_asc" || query.sort === "price_desc" ? 0 : offset,
          take: query.sort === "price_asc" || query.sort === "price_desc" ? 200 : query.limit,
        }),
        prisma.product.count({ where }),
      ]);

      const mapped = rawProducts.map((p) => {
        const minPrice = p.variants[0]?.priceMinor ?? 0;
        const totalAvailable = p.variants.reduce(
          (sum, v) => sum + Math.max(0, v.stockOnHand - v.stockReserved),
          0,
        );
        return {
          id: p.id,
          slug: p.slug,
          title: p.title,
          description: p.description,
          shop: p.shop,
          category: p.category,
          media: p.media,
          minPriceMinor: minPrice,
          currency: "INR",
          inStock: totalAvailable > 0,
          variants: p.variants.map((v) => ({
            id: v.id,
            title: v.title,
            sku: v.sku,
            priceMinor: v.priceMinor,
            compareAtPriceMinor: v.compareAtPriceMinor,
            currency: v.currency,
            availableStock: Math.max(0, v.stockOnHand - v.stockReserved),
          })),
        };
      });

      if (query.sort === "price_asc") {
        mapped.sort((a, b) => a.minPriceMinor - b.minPriceMinor);
      } else if (query.sort === "price_desc") {
        mapped.sort((a, b) => b.minPriceMinor - a.minPriceMinor);
      } else if (query.sort === "relevance" && matchedIds) {
        const rankOrder = new Map(matchedIds.map((id, idx) => [id, idx]));
        mapped.sort((a, b) => (rankOrder.get(a.id) ?? 9999) - (rankOrder.get(b.id) ?? 9999));
      }

      const paged =
        query.sort === "price_asc" || query.sort === "price_desc"
          ? mapped.slice(offset, offset + query.limit)
          : mapped;

      res.json({ products: paged, page: query.page, limit: query.limit, total });
    } catch (err) {
      next(err);
    }
  });

  router.get("/products/:productId", async (req, res, next) => {
    try {
      const productId = String(req.params.productId || "");
      const product = await prisma.product.findFirst({
        where: {
          OR: [{ id: productId }, { slug: productId }],
          status: "PUBLISHED",
          moderationStatus: "APPROVED",
          shop: { status: "ACTIVE" },
        },
        include: {
          shop: { select: { id: true, slug: true, name: true, description: true, logoUrl: true } },
          category: { select: { id: true, slug: true, name: true } },
          media: { orderBy: { sortOrder: "asc" } },
          variants: {
            where: { isActive: true },
            orderBy: { priceMinor: "asc" },
          },
          reviews: {
            where: { moderationStatus: "APPROVED" },
            include: { user: { select: { name: true } } },
            orderBy: { createdAt: "desc" },
            take: 20,
          },
        },
      });

      if (!product) {
        return next(new AppError("NOT_FOUND", "Product not found"));
      }

      res.json({
        product: {
          id: product.id,
          slug: product.slug,
          title: product.title,
          description: product.description,
          shop: product.shop,
          category: product.category,
          media: product.media,
          variants: product.variants.map((v) => ({
            id: v.id,
            title: v.title,
            sku: v.sku,
            attributes: v.attributesJson,
            priceMinor: v.priceMinor,
            compareAtPriceMinor: v.compareAtPriceMinor,
            currency: v.currency,
            availableStock: Math.max(0, v.stockOnHand - v.stockReserved),
          })),
          reviews: product.reviews.map((r) => ({
            id: r.id,
            rating: r.rating,
            title: r.title,
            body: r.body,
            authorName: r.user.name,
            createdAt: r.createdAt,
          })),
        },
      });
    } catch (err) {
      next(err);
    }
  });

  router.get("/stores/:slug", async (req, res, next) => {
    try {
      const slug = String(req.params.slug || "");
      const shop = await prisma.shop.findFirst({
        where: { slug, status: "ACTIVE" },
        select: {
          id: true,
          slug: true,
          name: true,
          description: true,
          logoUrl: true,
          bannerUrl: true,
          createdAt: true,
        },
      });
      if (!shop) {
        return next(new AppError("NOT_FOUND", "Storefront not found"));
      }

      const products = await prisma.product.findMany({
        where: {
          shopId: shop.id,
          status: "PUBLISHED",
          moderationStatus: "APPROVED",
          variants: { some: { isActive: true } },
        },
        include: {
          category: { select: { id: true, slug: true, name: true } },
          media: { orderBy: { sortOrder: "asc" }, take: 1 },
          variants: {
            where: { isActive: true },
            select: {
              id: true,
              title: true,
              priceMinor: true,
              compareAtPriceMinor: true,
              currency: true,
              stockOnHand: true,
              stockReserved: true,
            },
            orderBy: { priceMinor: "asc" },
          },
        },
        orderBy: { createdAt: "desc" },
        take: 50,
      });

      res.json({
        store: shop,
        products: products.map((p) => ({
          id: p.id,
          slug: p.slug,
          title: p.title,
          category: p.category,
          media: p.media,
          minPriceMinor: p.variants[0]?.priceMinor ?? 0,
          inStock: p.variants.some((v) => v.stockOnHand - v.stockReserved > 0),
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
