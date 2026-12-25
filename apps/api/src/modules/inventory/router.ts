import { paginationQuerySchema } from "@marketnest/contracts";
import type { PrismaClient } from "@prisma/client";
import { Router } from "express";
import { z } from "zod";
import { AppError } from "../../lib/errors.js";
import { recordAuditEntry } from "../audit/service.js";
import { requireShopCapability } from "../permissions/service.js";

const adjustStockSchema = z.object({
  quantityDelta: z.number().int().min(-50_000).max(50_000).refine((v) => v !== 0, "Delta cannot be 0"),
  note: z.string().trim().min(3).max(200),
});

export function createShopInventoryRouter(prisma: PrismaClient): Router {
  const router = Router({ mergeParams: true });

  router.get(
    "/movements",
    requireShopCapability(prisma, "inventory.read"),
    async (req, res, next) => {
      try {
        const query = paginationQuerySchema.parse(req.query);
        const shopId = req.shopAccess!.shop.id;
        const [movements, total] = await Promise.all([
          prisma.inventoryMovement.findMany({
            where: { shopId },
            include: {
              variant: {
                select: {
                  id: true,
                  sku: true,
                  title: true,
                  product: { select: { title: true } },
                },
              },
            },
            orderBy: { createdAt: "desc" },
            skip: (query.page - 1) * query.limit,
            take: query.limit,
          }),
          prisma.inventoryMovement.count({ where: { shopId } }),
        ]);
        res.json({ movements, page: query.page, limit: query.limit, total });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    "/variants/:variantId/adjust",
    requireShopCapability(prisma, "inventory.adjust"),
    async (req, res, next) => {
      try {
        const variantId = String(req.params.variantId || "");
        const input = adjustStockSchema.parse(req.body);
        const shopId = req.shopAccess!.shop.id;
        const actorId = req.auth!.user.id;

        const updated = await prisma.$transaction(async (tx) => {
          const lockedRows = await tx.$queryRaw<
            Array<{ id: string; stockOnHand: number; stockReserved: number }>
          >`
            SELECT "id", "stockOnHand", "stockReserved"
            FROM variants
            WHERE "id" = ${variantId} AND "shopId" = ${shopId}
            FOR UPDATE
          `;

          const row = lockedRows[0];
          if (!row) {
            throw new AppError("NOT_FOUND", "Variant not found in this shop");
          }

          const nextStock = row.stockOnHand + input.quantityDelta;
          if (nextStock < 0 || nextStock < row.stockReserved) {
            throw new AppError(
              "CONFLICT",
              `Cannot reduce stock below currently reserved quantity (${row.stockReserved})`,
            );
          }

          const saved = await tx.variant.update({
            where: { id: row.id },
            data: { stockOnHand: nextStock },
          });

          await tx.inventoryMovement.create({
            data: {
              shopId,
              variantId: row.id,
              kind: "MANUAL_ADJUSTMENT",
              quantityDelta: input.quantityDelta,
              reservedDelta: 0,
              referenceType: "Variant",
              referenceId: row.id,
              actorUserId: actorId,
              note: input.note,
            },
          });

          await recordAuditEntry(tx, {
            actorUserId: actorId,
            scopeType: "SHOP",
            shopId,
            action: "inventory.adjusted",
            targetType: "Variant",
            targetId: row.id,
            metadata: {
              previousStock: row.stockOnHand,
              nextStock,
              quantityDelta: input.quantityDelta,
            },
            requestId: req.requestId,
            ipAddress: req.ip,
          });

          return saved;
        });

        res.json({ variant: updated });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
