import { quantitySchema } from "@marketnest/contracts";
import type { PrismaClient } from "@prisma/client";
import { Router } from "express";
import { z } from "zod";
import { AppError } from "../../lib/errors.js";
import { requireAuth } from "../../middleware/auth.js";

const wishlistBodySchema = z.object({
  productId: z.string().trim().min(1),
});

const addCartItemSchema = z.object({
  variantId: z.string().trim().min(1),
  quantity: quantitySchema,
});

const updateCartItemSchema = z.object({
  quantity: quantitySchema,
});

export function createWishlistRouter(prisma: PrismaClient): Router {
  const router = Router();

  router.get("/", requireAuth, async (req, res, next) => {
    try {
      const items = await prisma.wishlistItem.findMany({
        where: { userId: req.auth!.user.id },
        include: {
          product: {
            select: {
              id: true,
              slug: true,
              title: true,
              status: true,
              shop: { select: { slug: true, name: true, status: true } },
              media: { orderBy: { sortOrder: "asc" }, take: 1 },
              variants: {
                where: { isActive: true },
                orderBy: { priceMinor: "asc" },
                take: 1,
                select: { priceMinor: true, stockOnHand: true, stockReserved: true },
              },
            },
          },
        },
        orderBy: { createdAt: "desc" },
        take: 50,
      });
      res.json({ items });
    } catch (err) {
      next(err);
    }
  });

  router.post("/", requireAuth, async (req, res, next) => {
    try {
      const input = wishlistBodySchema.parse(req.body);
      const product = await prisma.product.findFirst({
        where: {
          id: input.productId,
          status: "PUBLISHED",
          moderationStatus: "APPROVED",
          shop: { status: "ACTIVE" },
        },
      });
      if (!product) {
        return next(new AppError("NOT_FOUND", "Product not available"));
      }
      const item = await prisma.wishlistItem.upsert({
        where: {
          userId_productId: { userId: req.auth!.user.id, productId: product.id },
        },
        create: { userId: req.auth!.user.id, productId: product.id },
        update: {},
      });
      res.status(201).json({ item });
    } catch (err) {
      next(err);
    }
  });

  router.delete("/:productId", requireAuth, async (req, res, next) => {
    try {
      const productId = String(req.params.productId || "");
      await prisma.wishlistItem.deleteMany({
        where: { userId: req.auth!.user.id, productId },
      });
      res.status(204).end();
    } catch (err) {
      next(err);
    }
  });

  return router;
}

export function createCartRouter(prisma: PrismaClient): Router {
  const router = Router();

  router.get("/", requireAuth, async (req, res, next) => {
    try {
      const cart = await prisma.cart.findUnique({
        where: { userId: req.auth!.user.id },
        include: {
          items: {
            include: {
              variant: {
                include: {
                  product: {
                    select: {
                      id: true,
                      slug: true,
                      title: true,
                      status: true,
                      moderationStatus: true,
                      media: { orderBy: { sortOrder: "asc" }, take: 1 },
                    },
                  },
                  shop: {
                    select: { id: true, slug: true, name: true, status: true },
                  },
                },
              },
            },
            orderBy: { createdAt: "asc" },
          },
        },
      });

      const items = (cart?.items ?? []).map((item) => {
        const available = Math.max(0, item.variant.stockOnHand - item.variant.stockReserved);
        return {
          id: item.id,
          variantId: item.variantId,
          quantity: item.quantity,
          unitPriceMinor: item.variant.priceMinor,
          lineSubtotalMinor: item.variant.priceMinor * item.quantity,
          availableStock: available,
          title: item.variant.product.title,
          variantTitle: item.variant.title,
          sku: item.variant.sku,
          productId: item.variant.product.id,
          imageUrl: item.variant.product.media[0]?.url || "/seed-media/ceramic-vessel.png",
          shop: item.variant.shop,
        };
      });

      const subtotalMinor = items.reduce((s, i) => s + i.lineSubtotalMinor, 0);
      res.json({ items, subtotalMinor, currency: "INR" });
    } catch (err) {
      next(err);
    }
  });

  router.post("/items", requireAuth, async (req, res, next) => {
    try {
      const input = addCartItemSchema.parse(req.body);
      const userId = req.auth!.user.id;

      const item = await prisma.$transaction(async (tx) => {
        const variant = await tx.variant.findUnique({
          where: { id: input.variantId },
          include: {
            product: true,
            shop: true,
          },
        });
        if (
          !variant ||
          !variant.isActive ||
          variant.product.status !== "PUBLISHED" ||
          variant.product.moderationStatus !== "APPROVED" ||
          variant.shop.status !== "ACTIVE"
        ) {
          throw new AppError("NOT_FOUND", "Purchasable product variant not found");
        }

        const cart = await tx.cart.upsert({
          where: { userId },
          create: { userId },
          update: {},
        });

        const existing = await tx.cartItem.findUnique({
          where: { cartId_variantId: { cartId: cart.id, variantId: variant.id } },
        });
        const nextQty = (existing?.quantity ?? 0) + input.quantity;
        const available = variant.stockOnHand - variant.stockReserved;
        if (nextQty > available) {
          throw new AppError(
            "INSUFFICIENT_STOCK",
            `Only ${Math.max(0, available)} unit(s) currently available`,
          );
        }

        return tx.cartItem.upsert({
          where: { cartId_variantId: { cartId: cart.id, variantId: variant.id } },
          create: { cartId: cart.id, variantId: variant.id, quantity: nextQty },
          update: { quantity: nextQty },
        });
      });

      res.status(201).json({ item });
    } catch (err) {
      next(err);
    }
  });

  router.patch("/items/:itemId", requireAuth, async (req, res, next) => {
    try {
      const itemId = String(req.params.itemId || "");
      const input = updateCartItemSchema.parse(req.body);
      const userId = req.auth!.user.id;

      const updated = await prisma.$transaction(async (tx) => {
        const item = await tx.cartItem.findFirst({
          where: { id: itemId, cart: { userId } },
          include: { variant: true },
        });
        if (!item) {
          throw new AppError("NOT_FOUND", "Cart item not found");
        }
        const available = item.variant.stockOnHand - item.variant.stockReserved;
        if (input.quantity > available) {
          throw new AppError(
            "INSUFFICIENT_STOCK",
            `Only ${Math.max(0, available)} unit(s) currently available`,
          );
        }
        return tx.cartItem.update({
          where: { id: item.id },
          data: { quantity: input.quantity },
        });
      });

      res.json({ item: updated });
    } catch (err) {
      next(err);
    }
  });

  router.delete("/items/:itemId", requireAuth, async (req, res, next) => {
    try {
      const itemId = String(req.params.itemId || "");
      const deleted = await prisma.cartItem.deleteMany({
        where: { id: itemId, cart: { userId: req.auth!.user.id } },
      });
      if (deleted.count === 0) {
        return next(new AppError("NOT_FOUND", "Cart item not found"));
      }
      res.status(204).end();
    } catch (err) {
      next(err);
    }
  });

  return router;
}
