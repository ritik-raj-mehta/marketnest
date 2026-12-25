import { calculateBpsMinor, idempotencyKeySchema } from "@marketnest/contracts";
import type { Prisma, PrismaClient } from "@prisma/client";
import crypto from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import type { AppConfig } from "../../config/env.js";
import { AppError } from "../../lib/errors.js";
import { requireAuth } from "../../middleware/auth.js";
import { recordAuditEntry } from "../audit/service.js";
import { assertShopSellingAllowed } from "../subscriptions/service.js";
import { priceCartLines } from "./pricing.js";

const createCheckoutSchema = z.object({
  addressId: z.string().trim().min(1),
  idempotencyKey: idempotencyKeySchema,
  couponCode: z.string().trim().max(32).optional().nullable(),
  shopId: z.string().trim().min(1).optional(), // Optional single-shop checkout filter
});

const simulatorPaySchema = z.object({
  outcome: z.enum(["SUCCEED", "FAIL", "COD_SIMULATED", "LATE_AFTER_EXPIRY"]).default("SUCCEED"),
});

const RESERVATION_TTL_MS = 15 * 60_000;

export async function releaseExpiredReservationsForVariants(
  tx: Prisma.TransactionClient,
  variantIds: readonly string[],
  now: Date,
): Promise<void> {
  if (variantIds.length === 0) return;

  const expired = await tx.$queryRaw<
    Array<{ id: string; variantId: string; shopId: string; quantity: number; checkoutAttemptId: string }>
  >`
    SELECT "id", "variantId", "shopId", "quantity", "checkoutAttemptId"
    FROM reservations
    WHERE "variantId" = ANY(${variantIds as string[]}::text[])
      AND "status" = 'ACTIVE'
      AND "expiresAt" < ${now}
    FOR UPDATE
  `;

  for (const resv of expired) {
    await tx.reservation.update({
      where: { id: resv.id },
      data: { status: "EXPIRED", releasedAt: now },
    });
    await tx.variant.update({
      where: { id: resv.variantId },
      data: { stockReserved: { decrement: resv.quantity } },
    });
    await tx.inventoryMovement.create({
      data: {
        shopId: resv.shopId,
        variantId: resv.variantId,
        kind: "RELEASE",
        quantityDelta: 0,
        reservedDelta: -resv.quantity,
        referenceType: "Reservation",
        referenceId: resv.id,
        note: "Released expired checkout reservation",
      },
    });
  }
}

export async function commitSuccessfulOrderCapture(
  tx: Prisma.TransactionClient,
  params: {
    checkoutAttemptId: string;
    paymentAttemptId: string;
    providerPaymentId: string;
    isCod: boolean;
    now: Date;
    clearCartUserId?: string;
  },
): Promise<{ status: "PAID" | "LATE_EXCEPTION_REFUND_REQUIRED"; parentOrderId: string }> {
  const attempt = await tx.checkoutAttempt.findUniqueOrThrow({
    where: { id: params.checkoutAttemptId },
    include: {
      parentOrder: {
        include: { sellerOrders: true },
      },
      reservations: { orderBy: { variantId: "asc" } },
    },
  });

  const parentOrder = attempt.parentOrder!;
  if (parentOrder.paymentStatus === "PAID") {
    return { status: "PAID", parentOrderId: parentOrder.id };
  }

  // Lock involved variants in sorted ID order
  const variantIds = [...new Set(attempt.reservations.map((r) => r.variantId))].sort();
  if (variantIds.length > 0) {
    await tx.$queryRaw`
      SELECT "id" FROM variants WHERE "id" = ANY(${variantIds}::text[]) ORDER BY "id" ASC FOR UPDATE
    `;
  }

  const anyExpired = attempt.reservations.some(
    (r) => r.status !== "ACTIVE" || r.expiresAt.getTime() < params.now.getTime(),
  );

  if (anyExpired) {
    // Release any still-active reservations from this timed-out checkout
    for (const r of attempt.reservations) {
      if (r.status === "ACTIVE") {
        await tx.reservation.update({
          where: { id: r.id },
          data: { status: "EXPIRED", releasedAt: params.now },
        });
        await tx.variant.update({
          where: { id: r.variantId },
          data: { stockReserved: { decrement: r.quantity } },
        });
        await tx.inventoryMovement.create({
          data: {
            shopId: r.shopId,
            variantId: r.variantId,
            kind: "RELEASE",
            quantityDelta: 0,
            reservedDelta: -r.quantity,
            referenceType: "Reservation",
            referenceId: r.id,
            note: "Expired before late payment confirmation",
          },
        });
      }
    }

    // Check if unreserved stock still exists; if unavailable, route to safe exception/refund flow
    let allStockStillAvailable = true;
    for (const r of attempt.reservations) {
      const v = await tx.variant.findUniqueOrThrow({ where: { id: r.variantId } });
      if (v.stockOnHand - v.stockReserved < r.quantity) {
        allStockStillAvailable = false;
        break;
      }
    }

    if (!allStockStillAvailable) {
      await tx.checkoutAttempt.update({
        where: { id: attempt.id },
        data: { status: "EXPIRED_LATE_PAYMENT_EXCEPTION" },
      });
      await tx.paymentAttempt.update({
        where: { id: params.paymentAttemptId },
        data: {
          status: "REFUND_REQUIRED_LATE",
          providerPaymentId: params.providerPaymentId,
          failureReason: "Payment captured after reservation expiry and stock is no longer available",
        },
      });
      await tx.parentOrder.update({
        where: { id: parentOrder.id },
        data: {
          paymentStatus: "PAYMENT_EXCEPTION_REFUND_PENDING",
          overallStatus: "PAYMENT_EXCEPTION",
        },
      });
      for (const so of parentOrder.sellerOrders) {
        await tx.sellerOrder.update({
          where: { id: so.id },
          data: { fulfilmentStatus: "CANCELED" },
        });
      }

      await tx.refund.create({
        data: {
          parentOrderId: parentOrder.id,
          paymentAttemptId: params.paymentAttemptId,
          requestedByUserId: attempt.userId,
          amountMinor: attempt.totalMinor,
          currency: attempt.currency,
          reason: "Automatic refund queued: late payment after reservation expiry without remaining stock",
          status: "REQUESTED",
          idempotencyKey: `late-refund-${params.paymentAttemptId}`,
        },
      });

      await tx.notification.create({
        data: {
          userId: attempt.userId,
          type: "ORDER_LATE_PAYMENT_EXCEPTION",
          title: `Payment exception for order ${parentOrder.orderNumber}`,
          body: "Your reservation expired and stock sold out before payment arrived. A refund has been queued automatically.",
          linkPath: `/orders/${parentOrder.id}`,
        },
      });

      return { status: "LATE_EXCEPTION_REFUND_REQUIRED", parentOrderId: parentOrder.id };
    }
  }

  // Commit stock cleanly (whether within reservation window or recovered with unreserved stock)
  for (const r of attempt.reservations) {
    if (r.status === "ACTIVE") {
      await tx.reservation.update({
        where: { id: r.id },
        data: { status: "COMMITTED", committedAt: params.now },
      });
      await tx.variant.update({
        where: { id: r.variantId },
        data: {
          stockOnHand: { decrement: r.quantity },
          stockReserved: { decrement: r.quantity },
        },
      });
    } else {
      await tx.variant.update({
        where: { id: r.variantId },
        data: { stockOnHand: { decrement: r.quantity } },
      });
    }

    await tx.inventoryMovement.create({
      data: {
        shopId: r.shopId,
        variantId: r.variantId,
        kind: "SALE_COMMIT",
        quantityDelta: -r.quantity,
        reservedDelta: r.status === "ACTIVE" ? -r.quantity : 0,
        referenceType: "ParentOrder",
        referenceId: parentOrder.id,
        actorUserId: attempt.userId,
        note: params.isCod ? "Committed via simulated COD" : "Committed on payment capture",
      },
    });
  }

  await tx.checkoutAttempt.update({
    where: { id: attempt.id },
    data: { status: "COMPLETED" },
  });

  await tx.paymentAttempt.update({
    where: { id: params.paymentAttemptId },
    data: {
      status: params.isCod ? "AUTHORIZED_SIMULATED" : "CAPTURED",
      providerPaymentId: params.providerPaymentId,
    },
  });

  await tx.parentOrder.update({
    where: { id: parentOrder.id },
    data: {
      paymentStatus: params.isCod ? "AWAITING_PAYMENT" : "PAID",
      overallStatus: params.isCod ? "COD_CONFIRMED" : "CONFIRMED",
    },
  });

  for (const so of parentOrder.sellerOrders) {
    await tx.sellerOrder.update({
      where: { id: so.id },
      data: {
        fulfilmentStatus: "PENDING_FULFILMENT",
        settlementStatus: params.isCod ? "UNSETTLED" : "ACCRUED",
      },
    });

    await tx.shipment.upsert({
      where: { sellerOrderId: so.id },
      create: {
        sellerOrderId: so.id,
        carrier: "MarketNest Demo Express",
        trackingCode: `MND-${so.sellerOrderNumber.slice(-8)}`,
        status: "PENDING",
        eventsJson: [
          {
            status: "PENDING",
            timestamp: params.now.toISOString(),
            note: "Order confirmed and awaiting seller packing (simulated tracking)",
          },
        ],
      },
      update: {},
    });

    if (!params.isCod) {
      const sub = await tx.subscription.findFirst({
        where: { shopId: so.shopId, status: { in: ["ACTIVE", "TRIAL", "GRACE"] } },
        include: { plan: true },
        orderBy: { createdAt: "desc" },
      });
      const commissionBps = sub?.plan.commissionBps ?? 800;
      const commissionMinor = calculateBpsMinor(so.totalMinor, commissionBps);
      const netMinor = Math.max(0, so.totalMinor - commissionMinor);

      await tx.commissionEntry.create({
        data: {
          sellerOrderId: so.id,
          shopId: so.shopId,
          grossMinor: so.totalMinor,
          commissionBps,
          commissionMinor,
          type: "CHARGE",
          note: "Simulated platform commission",
        },
      });
      await tx.settlementEntry.create({
        data: {
          sellerOrderId: so.id,
          shopId: so.shopId,
          netMinor,
          currency: so.currency,
          status: "ACCRUED",
          note: "Simulated seller settlement accrual (no live transfer)",
        },
      });
    }
  }

  if (params.clearCartUserId) {
    const cart = await tx.cart.findUnique({ where: { userId: params.clearCartUserId } });
    if (cart) {
      await tx.cartItem.deleteMany({
        where: {
          cartId: cart.id,
          variantId: { in: variantIds },
        },
      });
    }
  }

  await tx.notification.create({
    data: {
      userId: attempt.userId,
      type: "ORDER_CONFIRMED",
      title: `Order ${parentOrder.orderNumber} confirmed`,
      body: params.isCod
        ? "Your simulated Cash-on-Delivery order is confirmed."
        : "Your sandbox payment was captured and your order is being prepared.",
      linkPath: `/orders/${parentOrder.id}`,
    },
  });

  return { status: "PAID", parentOrderId: parentOrder.id };
}

export function createCheckoutRouter(prisma: PrismaClient, config: AppConfig): Router {
  const router = Router();

  router.post("/attempts", requireAuth, async (req, res, next) => {
    try {
      const input = createCheckoutSchema.parse(req.body);
      const userId = req.auth!.user.id;

      // Return existing attempt idempotently if client retries or double-clicks
      const existing = await prisma.checkoutAttempt.findUnique({
        where: { idempotencyKey: input.idempotencyKey },
        include: {
          parentOrder: { include: { sellerOrders: { include: { lines: true } } } },
          paymentAttempts: true,
        },
      });
      if (existing) {
        if (existing.userId !== userId) {
          return next(new AppError("CONFLICT", "Idempotency key already used"));
        }
        res.status(200).json({
          idempotentReplay: true,
          checkoutAttempt: existing,
          parentOrder: existing.parentOrder,
          paymentAttempt: existing.paymentAttempts[0] ?? null,
          notice: "Demo — no real payments",
        });
        return;
      }

      const now = new Date();
      const expiresAt = new Date(now.getTime() + RESERVATION_TTL_MS);

      const created = await prisma.$transaction(async (tx) => {
        const address = await tx.address.findFirst({
          where: { id: input.addressId, userId },
        });
        if (!address) {
          throw new AppError("NOT_FOUND", "Delivery address not found");
        }

        const cart = await tx.cart.findUnique({
          where: { userId },
          include: {
            items: {
              include: {
                variant: {
                  include: { product: true, shop: true },
                },
              },
            },
          },
        });

        const selectedItems = (cart?.items ?? []).filter((item) =>
          input.shopId ? item.variant.shopId === input.shopId : true,
        );
        if (selectedItems.length === 0) {
          throw new AppError("VALIDATION_ERROR", "No items in cart for checkout");
        }

        const uniqueShopIds = [...new Set(selectedItems.map((i) => i.variant.shopId))];
        for (const sid of uniqueShopIds) {
          await assertShopSellingAllowed(tx, sid);
        }

        // Lock all involved variants in deterministic sorted ID order
        const sortedVariantIds = [...new Set(selectedItems.map((i) => i.variantId))].sort();
        await tx.$queryRaw`
          SELECT "id" FROM variants WHERE "id" = ANY(${sortedVariantIds}::text[]) ORDER BY "id" ASC FOR UPDATE
        `;

        // Release any expired active reservations on these variants before verifying available stock
        await releaseExpiredReservationsForVariants(tx, sortedVariantIds, now);

        const freshVariants = await tx.variant.findMany({
          where: { id: { in: sortedVariantIds } },
          include: { product: true },
        });
        const variantMap = new Map(freshVariants.map((v) => [v.id, v]));

        const pricedInput = selectedItems.map((item) => {
          const v = variantMap.get(item.variantId);
          if (!v || !v.isActive || v.product.status !== "PUBLISHED" || v.product.moderationStatus !== "APPROVED") {
            throw new AppError("CONFLICT", `Item "${item.variant.product.title}" is no longer available`);
          }
          const available = v.stockOnHand - v.stockReserved;
          if (available < item.quantity) {
            throw new AppError(
              "INSUFFICIENT_STOCK",
              `Insufficient stock for "${v.product.title}" (${v.title}): requested ${item.quantity}, available ${Math.max(0, available)}`,
            );
          }
          return {
            shopId: v.shopId,
            productId: v.productId,
            variantId: v.id,
            productTitle: v.product.title,
            variantTitle: v.title,
            sku: v.sku,
            unitPriceMinor: v.priceMinor,
            quantity: item.quantity,
          };
        });

        const priced = priceCartLines(pricedInput, input.couponCode);
        const addressSnapshot = {
          label: address.label,
          fullName: address.fullName,
          phone: address.phone,
          line1: address.line1,
          line2: address.line2,
          city: address.city,
          state: address.state,
          postalCode: address.postalCode,
          countryCode: address.countryCode,
        };

        const checkoutAttempt = await tx.checkoutAttempt.create({
          data: {
            userId,
            idempotencyKey: input.idempotencyKey,
            status: "PAYMENT_PENDING",
            currency: "INR",
            subtotalMinor: priced.subtotalMinor,
            discountMinor: priced.discountMinor,
            shippingMinor: priced.shippingMinor,
            totalMinor: priced.totalMinor,
            couponCode: priced.appliedCoupon,
            addressSnapshotJson: addressSnapshot as Prisma.InputJsonValue,
            expiresAt,
          },
        });

        for (const item of pricedInput) {
          const resv = await tx.reservation.create({
            data: {
              checkoutAttemptId: checkoutAttempt.id,
              variantId: item.variantId,
              shopId: item.shopId,
              quantity: item.quantity,
              status: "ACTIVE",
              expiresAt,
            },
          });
          await tx.variant.update({
            where: { id: item.variantId },
            data: { stockReserved: { increment: item.quantity } },
          });
          await tx.inventoryMovement.create({
            data: {
              shopId: item.shopId,
              variantId: item.variantId,
              kind: "RESERVE",
              quantityDelta: 0,
              reservedDelta: item.quantity,
              referenceType: "Reservation",
              referenceId: resv.id,
              actorUserId: userId,
              note: "Checkout stock reservation",
            },
          });
        }

        const orderSuffix = crypto.randomBytes(4).toString("hex").toUpperCase();
        const parentOrder = await tx.parentOrder.create({
          data: {
            orderNumber: `MN-${Date.now().toString().slice(-6)}-${orderSuffix}`,
            userId,
            checkoutAttemptId: checkoutAttempt.id,
            currency: "INR",
            subtotalMinor: priced.subtotalMinor,
            discountMinor: priced.discountMinor,
            shippingMinor: priced.shippingMinor,
            totalMinor: priced.totalMinor,
            paymentStatus: "AWAITING_PAYMENT",
            overallStatus: "OPEN",
            addressSnapshotJson: addressSnapshot as Prisma.InputJsonValue,
          },
        });

        for (let i = 0; i < priced.shopGroups.length; i++) {
          const group = priced.shopGroups[i]!;
          await tx.sellerOrder.create({
            data: {
              parentOrderId: parentOrder.id,
              shopId: group.shopId,
              sellerOrderNumber: `${parentOrder.orderNumber}-S${i + 1}`,
              currency: "INR",
              subtotalMinor: group.subtotalMinor,
              discountMinor: group.discountMinor,
              shippingMinor: group.shippingMinor,
              totalMinor: group.totalMinor,
              fulfilmentStatus: "PENDING_PAYMENT",
              refundStatus: "NONE",
              settlementStatus: "UNSETTLED",
              lines: {
                create: group.lines.map((l) => ({
                  productId: l.productId,
                  variantId: l.variantId,
                  productTitleSnapshot: l.productTitle,
                  variantTitleSnapshot: l.variantTitle,
                  skuSnapshot: l.sku,
                  quantity: l.quantity,
                  unitPriceMinor: l.unitPriceMinor,
                  lineSubtotalMinor: l.lineSubtotalMinor,
                  discountShareMinor: l.discountShareMinor,
                  shippingShareMinor: l.shippingShareMinor,
                  netTotalMinor: l.netTotalMinor,
                })),
              },
            },
          });
        }

        const paymentAttempt = await tx.paymentAttempt.create({
          data: {
            purpose: "ORDER_CHECKOUT",
            checkoutAttemptId: checkoutAttempt.id,
            parentOrderId: parentOrder.id,
            userId,
            providerMode: config.PAYMENTS_MODE,
            amountMinor: priced.totalMinor,
            currency: "INR",
            status: "CREATED",
            expiresAt,
            idempotencyKey: `pay-${input.idempotencyKey}`,
          },
        });

        await recordAuditEntry(tx, {
          actorUserId: userId,
          scopeType: "USER",
          action: "checkout.attempt_created",
          targetType: "CheckoutAttempt",
          targetId: checkoutAttempt.id,
          metadata: {
            totalMinor: priced.totalMinor,
            shopCount: priced.shopGroups.length,
          },
          requestId: req.requestId,
          ipAddress: req.ip,
        });

        const fullParent = await tx.parentOrder.findUniqueOrThrow({
          where: { id: parentOrder.id },
          include: {
            sellerOrders: {
              include: {
                shop: { select: { id: true, slug: true, name: true } },
                lines: true,
              },
            },
          },
        });

        return { checkoutAttempt, parentOrder: fullParent, paymentAttempt };
      });

      res.status(201).json({
        notice: "Demo — no real payments",
        paymentsMode: config.PAYMENTS_MODE,
        ...created,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post("/attempts/:attemptId/simulate-pay", requireAuth, async (req, res, next) => {
    try {
      if (config.PAYMENTS_MODE !== "simulator") {
        return next(
          new AppError(
            "FORBIDDEN",
            "Simulator payment endpoint cannot be used when PAYMENTS_MODE=razorpay_test",
          ),
        );
      }

      const attemptId = String(req.params.attemptId || "");
      const input = simulatorPaySchema.parse(req.body);
      const userId = req.auth!.user.id;

      const result = await prisma.$transaction(async (tx) => {
        const attempt = await tx.checkoutAttempt.findFirst({
          where: { id: attemptId, userId },
          include: {
            paymentAttempts: { orderBy: { createdAt: "desc" }, take: 1 },
            reservations: true,
            parentOrder: { include: { sellerOrders: true } },
          },
        });
        if (!attempt || !attempt.paymentAttempts[0] || !attempt.parentOrder) {
          throw new AppError("NOT_FOUND", "Checkout attempt not found");
        }

        const payAttempt = attempt.paymentAttempts[0];
        if (input.outcome === "FAIL") {
          const now = new Date();
          for (const r of attempt.reservations) {
            if (r.status === "ACTIVE") {
              await tx.reservation.update({
                where: { id: r.id },
                data: { status: "RELEASED", releasedAt: now },
              });
              await tx.variant.update({
                where: { id: r.variantId },
                data: { stockReserved: { decrement: r.quantity } },
              });
              await tx.inventoryMovement.create({
                data: {
                  shopId: r.shopId,
                  variantId: r.variantId,
                  kind: "RELEASE",
                  quantityDelta: 0,
                  reservedDelta: -r.quantity,
                  referenceType: "Reservation",
                  referenceId: r.id,
                  actorUserId: userId,
                  note: "Released on simulated payment failure",
                },
              });
            }
          }
          await tx.paymentAttempt.update({
            where: { id: payAttempt.id },
            data: { status: "FAILED", failureReason: "Simulated payment declined" },
          });
          await tx.checkoutAttempt.update({
            where: { id: attempt.id },
            data: { status: "FAILED" },
          });
          await tx.parentOrder.update({
            where: { id: attempt.parentOrder.id },
            data: { paymentStatus: "PAYMENT_FAILED" },
          });
          for (const so of attempt.parentOrder.sellerOrders) {
            await tx.sellerOrder.update({
              where: { id: so.id },
              data: { fulfilmentStatus: "CANCELED" },
            });
          }
          return { status: "FAILED", parentOrderId: attempt.parentOrder.id };
        }

        const effectiveNow =
          input.outcome === "LATE_AFTER_EXPIRY"
            ? new Date(attempt.expiresAt.getTime() + 60_000)
            : new Date();

        return commitSuccessfulOrderCapture(tx, {
          checkoutAttemptId: attempt.id,
          paymentAttemptId: payAttempt.id,
          providerPaymentId:
            input.outcome === "COD_SIMULATED"
              ? `sim_cod_${crypto.randomBytes(6).toString("hex")}`
              : `sim_pay_${crypto.randomBytes(6).toString("hex")}`,
          isCod: input.outcome === "COD_SIMULATED",
          now: effectiveNow,
          clearCartUserId: userId,
        });
      });

      const order = await prisma.parentOrder.findUnique({
        where: { id: result.parentOrderId },
        include: {
          sellerOrders: {
            include: { lines: true, shipment: true, shop: { select: { name: true, slug: true } } },
          },
          refunds: true,
        },
      });

      res.status(result.status === "FAILED" ? 402 : 200).json({
        notice: "Demo — no real payments",
        outcomeStatus: result.status,
        order,
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

export function createCustomerOrdersRouter(prisma: PrismaClient): Router {
  const router = Router();

  router.get("/", requireAuth, async (req, res, next) => {
    try {
      const orders = await prisma.parentOrder.findMany({
        where: { userId: req.auth!.user.id },
        include: {
          sellerOrders: {
            include: {
              shop: { select: { id: true, slug: true, name: true } },
              lines: true,
              shipment: true,
            },
          },
          refunds: true,
        },
        orderBy: { createdAt: "desc" },
        take: 30,
      });
      res.json({ orders });
    } catch (err) {
      next(err);
    }
  });

  router.get("/:orderId", requireAuth, async (req, res, next) => {
    try {
      const orderId = String(req.params.orderId || "");
      const order = await prisma.parentOrder.findFirst({
        where: { id: orderId, userId: req.auth!.user.id },
        include: {
          sellerOrders: {
            include: {
              shop: { select: { id: true, slug: true, name: true } },
              lines: true,
              shipment: true,
              returns: true,
            },
          },
          paymentAttempts: {
            select: {
              id: true,
              providerMode: true,
              amountMinor: true,
              currency: true,
              status: true,
              failureReason: true,
              createdAt: true,
            },
          },
          refunds: true,
        },
      });
      if (!order) {
        return next(new AppError("NOT_FOUND", "Order not found"));
      }
      res.json({ order });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
