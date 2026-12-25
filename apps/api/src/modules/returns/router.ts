import { paginationQuerySchema } from "@marketnest/contracts";
import type { PrismaClient } from "@prisma/client";
import { Router } from "express";
import { z } from "zod";
import { AppError } from "../../lib/errors.js";
import { requireAuth } from "../../middleware/auth.js";
import { recordAuditEntry } from "../audit/service.js";
import type { PaymentProvider } from "../payments/provider.js";
import { executeAuthorizedRefund } from "../payments/refunds.js";
import { requireShopCapability } from "../permissions/service.js";

const requestReturnSchema = z.object({
  sellerOrderId: z.string().trim().min(1),
  orderLineId: z.string().trim().min(1),
  quantity: z.number().int().min(1).max(999),
  reason: z.string().trim().min(5).max(400),
});

const reviewReturnSchema = z.object({
  decision: z.enum(["APPROVE", "REJECT"]),
  restockItems: z.boolean().default(true),
  reviewNotes: z.string().trim().max(400).optional().default(""),
  issueRefundNow: z.boolean().default(true),
});

export function createCustomerReturnsRouter(prisma: PrismaClient): Router {
  const router = Router();

  router.post("/", requireAuth, async (req, res, next) => {
    try {
      const input = requestReturnSchema.parse(req.body);
      const userId = req.auth!.user.id;

      const returnReq = await prisma.$transaction(async (tx) => {
        const order = await tx.sellerOrder.findFirst({
          where: {
            id: input.sellerOrderId,
            parentOrder: { userId },
          },
          include: {
            lines: { where: { id: input.orderLineId } },
          },
        });
        if (!order || order.lines.length === 0) {
          throw new AppError("NOT_FOUND", "Order line not found");
        }
        if (order.fulfilmentStatus !== "DELIVERED") {
          throw new AppError("CONFLICT", "Returns can only be requested for delivered orders");
        }
        const line = order.lines[0]!;
        const remainingQty = line.quantity - line.refundedQuantity;
        if (input.quantity > remainingQty) {
          throw new AppError("CONFLICT", `Only ${Math.max(0, remainingQty)} unit(s) eligible for return`);
        }

        const existingOpen = await tx.return.findFirst({
          where: {
            orderLineId: line.id,
            status: { in: ["REQUESTED", "APPROVED", "RECEIVED"] },
          },
        });
        if (existingOpen) {
          throw new AppError("CONFLICT", "An active return request already exists for this line");
        }

        return tx.return.create({
          data: {
            sellerOrderId: order.id,
            orderLineId: line.id,
            userId,
            kind: "RETURN",
            reason: input.reason,
            quantity: input.quantity,
            status: "REQUESTED",
          },
        });
      });

      res.status(201).json({ returnRequest: returnReq });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

export function createShopReturnsRouter(prisma: PrismaClient, provider: PaymentProvider): Router {
  const router = Router({ mergeParams: true });

  router.get(
    "/",
    requireShopCapability(prisma, "returns.review"),
    async (req, res, next) => {
      try {
        const query = paginationQuerySchema.parse(req.query);
        const shopId = req.shopAccess!.shop.id;
        const [returns, total] = await Promise.all([
          prisma.return.findMany({
            where: { sellerOrder: { shopId } },
            include: {
              orderLine: true,
              sellerOrder: { select: { sellerOrderNumber: true, parentOrderId: true } },
              user: { select: { name: true, email: true } },
              refund: true,
            },
            orderBy: { createdAt: "desc" },
            skip: (query.page - 1) * query.limit,
            take: query.limit,
          }),
          prisma.return.count({ where: { sellerOrder: { shopId } } }),
        ]);
        res.json({ returns, page: query.page, limit: query.limit, total });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    "/:returnId/review",
    requireShopCapability(prisma, "returns.review"),
    async (req, res, next) => {
      try {
        const returnId = String(req.params.returnId || "");
        const input = reviewReturnSchema.parse(req.body);
        const access = req.shopAccess!;
        const actorId = req.auth!.user.id;

        if (input.decision === "APPROVE" && input.issueRefundNow && !access.capabilities.has("refunds.approve")) {
          return next(new AppError("FORBIDDEN", "Missing refunds.approve permission to issue refund"));
        }

        const reviewResult = await prisma.$transaction(async (tx) => {
          const ret = await tx.return.findFirst({
            where: { id: returnId, sellerOrder: { shopId: access.shop.id } },
            include: {
              orderLine: true,
              sellerOrder: { include: { parentOrder: true } },
            },
          });
          if (!ret) {
            throw new AppError("NOT_FOUND", "Return request not found in this shop");
          }
          if (ret.status !== "REQUESTED") {
            throw new AppError("CONFLICT", `Return is already in status "${ret.status}"`);
          }

          if (input.decision === "REJECT") {
            const rejected = await tx.return.update({
              where: { id: ret.id },
              data: {
                status: "REJECTED",
                reviewedByUserId: actorId,
                reviewNotes: input.reviewNotes,
              },
            });
            await tx.notification.create({
              data: {
                userId: ret.userId,
                type: "RETURN_REJECTED",
                title: "Return request declined",
                body: input.reviewNotes || "Your return request was declined by the seller.",
                linkPath: `/orders/${ret.sellerOrder.parentOrderId}`,
              },
            });
            return { updatedReturn: rejected, refundPayload: null };
          }

          const line = ret.orderLine;
          const refundAmountMinor = Math.floor(
            (line.netTotalMinor * ret.quantity) / line.quantity,
          );

          if (input.restockItems) {
            await tx.variant.update({
              where: { id: line.variantId },
              data: { stockOnHand: { increment: ret.quantity } },
            });
            await tx.inventoryMovement.create({
              data: {
                shopId: access.shop.id,
                variantId: line.variantId,
                kind: "RETURN_RESTOCK",
                quantityDelta: ret.quantity,
                reservedDelta: 0,
                referenceType: "Return",
                referenceId: ret.id,
                actorUserId: actorId,
                note: "Restocked upon approved customer return",
              },
            });
          }

          await tx.orderLine.update({
            where: { id: line.id },
            data: {
              refundedQuantity: { increment: ret.quantity },
              refundedMinor: { increment: refundAmountMinor },
            },
          });

          const approved = await tx.return.update({
            where: { id: ret.id },
            data: {
              status: "APPROVED",
              reviewedByUserId: actorId,
              reviewNotes: input.reviewNotes,
              restockApplied: input.restockItems,
            },
          });

          await recordAuditEntry(tx, {
            actorUserId: actorId,
            scopeType: "SHOP",
            shopId: access.shop.id,
            action: "return.approved",
            targetType: "Return",
            targetId: ret.id,
            metadata: { restockItems: input.restockItems, refundAmountMinor },
            requestId: req.requestId,
            ipAddress: req.ip,
          });

          return {
            updatedReturn: approved,
            refundPayload:
              input.issueRefundNow && ret.sellerOrder.parentOrder.paymentStatus !== "AWAITING_PAYMENT"
                ? {
                    parentOrderId: ret.sellerOrder.parentOrderId,
                    sellerOrderId: ret.sellerOrderId,
                    amountMinor: refundAmountMinor,
                    returnId: ret.id,
                    customerUserId: ret.userId,
                  }
                : null,
          };
        });

        let refund = null;
        let finalReturn = reviewResult.updatedReturn;

        if (reviewResult.refundPayload) {
          const resRefund = await executeAuthorizedRefund(prisma, provider, {
            parentOrderId: reviewResult.refundPayload.parentOrderId,
            sellerOrderId: reviewResult.refundPayload.sellerOrderId,
            requestedByUserId: actorId,
            approvedByUserId: actorId,
            amountMinor: reviewResult.refundPayload.amountMinor,
            reason: input.reviewNotes || "Approved customer return refund",
            idempotencyKey: `return-refund-${reviewResult.refundPayload.returnId}`,
            maxAllowedByRoleMinor: access.role.maxRefundLimitMinor,
            requestId: req.requestId,
            ipAddress: req.ip,
          });
          refund = resRefund.refund;

          if (refund.status === "SUCCEEDED") {
            finalReturn = await prisma.return.update({
              where: { id: finalReturn.id },
              data: { status: "REFUNDED", refundId: refund.id },
            });
          }

          await prisma.notification.create({
            data: {
              userId: reviewResult.refundPayload.customerUserId,
              type: "RETURN_REFUNDED",
              title: "Return approved & refund issued",
              body: "Your return was approved and your sandbox refund has been processed.",
              linkPath: `/orders/${reviewResult.refundPayload.parentOrderId}`,
            },
          });
        }

        res.json({ returnRequest: finalReturn, refund });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
