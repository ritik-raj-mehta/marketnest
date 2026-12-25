import {
  assertValidTransition,
  paginationQuerySchema,
  SELLER_ORDER_FULFILMENT_TRANSITIONS,
} from "@marketnest/contracts";
import type { Prisma, PrismaClient } from "@prisma/client";
import { Router } from "express";
import { z } from "zod";
import { AppError } from "../../lib/errors.js";
import { requireAuth } from "../../middleware/auth.js";
import { recordAuditEntry } from "../audit/service.js";
import type { PaymentProvider } from "../payments/provider.js";
import { executeAuthorizedRefund } from "../payments/refunds.js";
import { requireShopCapability } from "../permissions/service.js";

const updateFulfilmentSchema = z.object({
  nextStatus: z.enum(["PACKED", "SHIPPED", "DELIVERED", "CANCELED"]),
  trackingNote: z.string().trim().max(240).optional(),
  carrier: z.string().trim().min(2).max(80).optional(),
});

const createReviewSchema = z.object({
  productId: z.string().trim().min(1),
  rating: z.number().int().min(1).max(5),
  title: z.string().trim().min(3).max(120),
  body: z.string().trim().min(10).max(2000),
});

const cancelOrderSchema = z.object({
  reason: z.string().trim().min(4).max(300).default("Customer requested cancellation"),
});

export function createShopOrdersRouter(prisma: PrismaClient, provider: PaymentProvider): Router {
  const router = Router({ mergeParams: true });

  router.get(
    "/",
    requireShopCapability(prisma, "orders.read"),
    async (req, res, next) => {
      try {
        const query = paginationQuerySchema.parse(req.query);
        const shopId = req.shopAccess!.shop.id;

        const [orders, total] = await Promise.all([
          prisma.sellerOrder.findMany({
            where: { shopId },
            include: {
              lines: true,
              shipment: true,
              returns: true,
              parentOrder: {
                select: {
                  id: true,
                  orderNumber: true,
                  paymentStatus: true,
                  addressSnapshotJson: true,
                  createdAt: true,
                },
              },
            },
            orderBy: { createdAt: "desc" },
            skip: (query.page - 1) * query.limit,
            take: query.limit,
          }),
          prisma.sellerOrder.count({ where: { shopId } }),
        ]);

        res.json({ orders, page: query.page, limit: query.limit, total });
      } catch (err) {
        next(err);
      }
    },
  );

  router.patch(
    "/:sellerOrderId/fulfilment",
    requireShopCapability(prisma, "orders.fulfil"),
    async (req, res, next) => {
      try {
        const sellerOrderId = String(req.params.sellerOrderId || "");
        const input = updateFulfilmentSchema.parse(req.body);
        const shopId = req.shopAccess!.shop.id;
        const actorId = req.auth!.user.id;
        const now = new Date();

        const updated = await prisma.$transaction(async (tx) => {
          const order = await tx.sellerOrder.findFirst({
            where: { id: sellerOrderId, shopId },
            include: {
              lines: true,
              shipment: true,
              parentOrder: { include: { paymentAttempts: { orderBy: { createdAt: "desc" }, take: 1 } } },
            },
          });
          if (!order) {
            throw new AppError("NOT_FOUND", "Seller order not found in this shop");
          }

          try {
            assertValidTransition(
              "SellerOrder",
              SELLER_ORDER_FULFILMENT_TRANSITIONS,
              order.fulfilmentStatus,
              input.nextStatus,
            );
          } catch (err) {
            throw new AppError(
              "CONFLICT",
              err instanceof Error ? err.message : "Invalid fulfilment state transition",
            );
          }

          const saved = await tx.sellerOrder.update({
            where: { id: order.id },
            data: {
              fulfilmentStatus: input.nextStatus,
              ...(input.nextStatus === "DELIVERED" ? { settlementStatus: "SETTLED_SIMULATED" } : {}),
            },
          });

          if (order.shipment) {
            const currentEvents = Array.isArray(order.shipment.eventsJson)
              ? (order.shipment.eventsJson as Array<Record<string, unknown>>)
              : [];
            const nextShipmentStatus =
              input.nextStatus === "PACKED"
                ? "PACKED"
                : input.nextStatus === "SHIPPED"
                  ? "IN_TRANSIT"
                  : input.nextStatus === "DELIVERED"
                    ? "DELIVERED"
                    : "CANCELED";

            await tx.shipment.update({
              where: { id: order.shipment.id },
              data: {
                status: nextShipmentStatus,
                ...(input.carrier ? { carrier: input.carrier } : {}),
                ...(input.nextStatus === "SHIPPED" ? { dispatchedAt: now } : {}),
                ...(input.nextStatus === "DELIVERED" ? { deliveredAt: now } : {}),
                eventsJson: [
                  ...currentEvents,
                  {
                    status: nextShipmentStatus,
                    timestamp: now.toISOString(),
                    note: input.trackingNote || `Order marked ${input.nextStatus.toLowerCase()} (simulated)`,
                  },
                ] as Prisma.InputJsonValue,
              },
            });
          }

          if (input.nextStatus === "CANCELED") {
            for (const line of order.lines) {
              await tx.variant.update({
                where: { id: line.variantId },
                data: { stockOnHand: { increment: line.quantity } },
              });
              await tx.inventoryMovement.create({
                data: {
                  shopId,
                  variantId: line.variantId,
                  kind: "RETURN_RESTOCK",
                  quantityDelta: line.quantity,
                  reservedDelta: 0,
                  referenceType: "SellerOrder",
                  referenceId: order.id,
                  actorUserId: actorId,
                  note: "Restocked upon seller order cancellation",
                },
              });
            }
          }

          if (input.nextStatus === "DELIVERED") {
            await tx.settlementEntry.updateMany({
              where: { sellerOrderId: order.id, status: "ACCRUED" },
              data: { status: "SETTLED_SIMULATED" },
            });
          }

          await tx.notification.create({
            data: {
              userId: order.parentOrder.userId,
              type: `ORDER_${input.nextStatus}`,
              title: `Order ${order.sellerOrderNumber} is ${input.nextStatus.toLowerCase()}`,
              body: input.trackingNote || `Your shipment status updated to ${input.nextStatus}.`,
              linkPath: `/orders/${order.parentOrderId}`,
            },
          });

          await recordAuditEntry(tx, {
            actorUserId: actorId,
            scopeType: "SHOP",
            shopId,
            action: `order.fulfilment_${input.nextStatus.toLowerCase()}`,
            targetType: "SellerOrder",
            targetId: order.id,
            requestId: req.requestId,
            ipAddress: req.ip,
          });

          return { saved, wasPaid: order.parentOrder.paymentStatus === "PAID", totalMinor: order.totalMinor, parentOrderId: order.parentOrderId };
        });

        // If seller canceled a paid order, trigger refund via PaymentProvider outside DB tx
        if (input.nextStatus === "CANCELED" && updated.wasPaid) {
          await executeAuthorizedRefund(prisma, provider, {
            parentOrderId: updated.parentOrderId,
            sellerOrderId,
            requestedByUserId: actorId,
            approvedByUserId: actorId,
            amountMinor: updated.totalMinor,
            reason: input.trackingNote || "Seller canceled paid order",
            idempotencyKey: `seller-cancel-${sellerOrderId}`,
            requestId: req.requestId,
            ipAddress: req.ip,
          });
        }

        res.json({ sellerOrder: updated.saved });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}

export function createCustomerOrderActionsRouter(
  prisma: PrismaClient,
  provider: PaymentProvider,
): Router {
  const router = Router();

  router.post("/:parentOrderId/seller-orders/:sellerOrderId/cancel", requireAuth, async (req, res, next) => {
    try {
      const parentOrderId = String(req.params.parentOrderId || "");
      const sellerOrderId = String(req.params.sellerOrderId || "");
      const input = cancelOrderSchema.parse(req.body ?? {});
      const userId = req.auth!.user.id;

      const canceled = await prisma.$transaction(async (tx) => {
        const order = await tx.sellerOrder.findFirst({
          where: {
            id: sellerOrderId,
            parentOrderId,
            parentOrder: { userId },
          },
          include: {
            lines: true,
            parentOrder: true,
          },
        });
        if (!order) {
          throw new AppError("NOT_FOUND", "Order not found");
        }
        if (order.fulfilmentStatus !== "PENDING_FULFILMENT" && order.fulfilmentStatus !== "PACKED") {
          throw new AppError(
            "CONFLICT",
            `Cannot cancel order in fulfilment status "${order.fulfilmentStatus}"`,
          );
        }

        const saved = await tx.sellerOrder.update({
          where: { id: order.id },
          data: { fulfilmentStatus: "CANCELED" },
        });

        await tx.shipment.updateMany({
          where: { sellerOrderId: order.id },
          data: { status: "CANCELED" },
        });

        for (const line of order.lines) {
          await tx.variant.update({
            where: { id: line.variantId },
            data: { stockOnHand: { increment: line.quantity } },
          });
          await tx.inventoryMovement.create({
            data: {
              shopId: order.shopId,
              variantId: line.variantId,
              kind: "RETURN_RESTOCK",
              quantityDelta: line.quantity,
              reservedDelta: 0,
              referenceType: "SellerOrder",
              referenceId: order.id,
              actorUserId: userId,
              note: "Restocked upon customer cancellation",
            },
          });
        }

        await recordAuditEntry(tx, {
          actorUserId: userId,
          scopeType: "USER",
          shopId: order.shopId,
          action: "order.customer_canceled",
          targetType: "SellerOrder",
          targetId: order.id,
          metadata: { reason: input.reason },
          requestId: req.requestId,
          ipAddress: req.ip,
        });

        return {
          saved,
          wasPaid: order.parentOrder.paymentStatus === "PAID" || order.parentOrder.paymentStatus === "PARTIALLY_REFUNDED",
          totalMinor: order.totalMinor,
        };
      });

      let refund = null;
      if (canceled.wasPaid) {
        const resRefund = await executeAuthorizedRefund(prisma, provider, {
          parentOrderId,
          sellerOrderId,
          requestedByUserId: userId,
          approvedByUserId: userId,
          amountMinor: canceled.totalMinor,
          reason: input.reason,
          idempotencyKey: `cust-cancel-${sellerOrderId}`,
          requestId: req.requestId,
          ipAddress: req.ip,
        });
        refund = resRefund.refund;
      }

      res.json({ sellerOrder: canceled.saved, refund });
    } catch (err) {
      next(err);
    }
  });

  router.post("/seller-orders/:sellerOrderId/reviews", requireAuth, async (req, res, next) => {
    try {
      const sellerOrderId = String(req.params.sellerOrderId || "");
      const input = createReviewSchema.parse(req.body);
      const userId = req.auth!.user.id;

      const sellerOrder = await prisma.sellerOrder.findFirst({
        where: {
          id: sellerOrderId,
          parentOrder: { userId },
          fulfilmentStatus: "DELIVERED",
          lines: { some: { productId: input.productId } },
        },
      });
      if (!sellerOrder) {
        return next(
          new AppError(
            "FORBIDDEN",
            "Only customers with a delivered purchase of this item can leave a verified review",
          ),
        );
      }

      const existing = await prisma.review.findUnique({
        where: {
          productId_userId_sellerOrderId: {
            productId: input.productId,
            userId,
            sellerOrderId: sellerOrder.id,
          },
        },
      });
      if (existing) {
        return next(new AppError("CONFLICT", "You already reviewed this product for this order"));
      }

      const review = await prisma.review.create({
        data: {
          productId: input.productId,
          userId,
          sellerOrderId: sellerOrder.id,
          rating: input.rating,
          title: input.title,
          body: input.body,
          moderationStatus: "APPROVED",
        },
      });

      res.status(201).json({ review });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
