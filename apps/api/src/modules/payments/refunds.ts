import { calculateBpsMinor } from "@marketnest/contracts";
import type { PrismaClient } from "@prisma/client";
import { AppError } from "../../lib/errors.js";
import { recordAuditEntry } from "../audit/service.js";
import type { PaymentProvider } from "./provider.js";

export interface ExecuteRefundInput {
  parentOrderId: string;
  sellerOrderId?: string | null;
  requestedByUserId: string;
  approvedByUserId: string;
  amountMinor: number;
  reason: string;
  idempotencyKey: string;
  maxAllowedByRoleMinor?: number | null;
  requestId?: string;
  ipAddress?: string;
}

/**
 * Reserves refundable balance atomically inside a DB row lock, calls provider refund
 * OUTSIDE the database transaction, then settles ledger statuses atomically.
 */
export async function executeAuthorizedRefund(
  prisma: PrismaClient,
  provider: PaymentProvider,
  input: ExecuteRefundInput,
) {
  if (!Number.isInteger(input.amountMinor) || input.amountMinor <= 0) {
    throw new AppError("VALIDATION_ERROR", "Refund amount must be positive integer minor units");
  }

  if (
    input.maxAllowedByRoleMinor !== undefined &&
    input.maxAllowedByRoleMinor !== null &&
    input.amountMinor > input.maxAllowedByRoleMinor
  ) {
    throw new AppError(
      "FORBIDDEN",
      `Refund amount exceeds role refund approval limit (${input.maxAllowedByRoleMinor} minor units)`,
    );
  }

  const existingIdem = await prisma.refund.findUnique({
    where: { idempotencyKey: input.idempotencyKey },
  });
  if (existingIdem) {
    return { refund: existingIdem, idempotentReplay: true };
  }

  const reserved = await prisma.$transaction(async (tx) => {
    const parentLocked = await tx.$queryRaw<
      Array<{ id: string; totalMinor: number; currency: string; paymentStatus: string }>
    >`
      SELECT "id", "totalMinor", "currency", "paymentStatus"
      FROM parent_orders
      WHERE "id" = ${input.parentOrderId}
      FOR UPDATE
    `;
    const parentOrder = parentLocked[0];
    if (!parentOrder) {
      throw new AppError("NOT_FOUND", "Parent order not found");
    }

    if (
      parentOrder.paymentStatus !== "PAID" &&
      parentOrder.paymentStatus !== "PARTIALLY_REFUNDED" &&
      parentOrder.paymentStatus !== "PAYMENT_EXCEPTION_REFUND_PENDING"
    ) {
      throw new AppError(
        "CONFLICT",
        `Cannot refund order in payment status "${parentOrder.paymentStatus}"`,
      );
    }

    const paymentAttempt = await tx.paymentAttempt.findFirst({
      where: {
        parentOrderId: parentOrder.id,
        status: { in: ["CAPTURED", "REFUND_REQUIRED_LATE"] },
      },
      orderBy: { createdAt: "desc" },
    });
    if (!paymentAttempt || !paymentAttempt.providerPaymentId) {
      throw new AppError("CONFLICT", "No captured provider payment found for refund");
    }

    const existingParentRefunds = await tx.refund.aggregate({
      where: {
        parentOrderId: parentOrder.id,
        status: { in: ["REQUESTED", "PENDING", "SUCCEEDED"] },
      },
      _sum: { amountMinor: true },
    });
    const parentRefundedAlready = existingParentRefunds._sum.amountMinor ?? 0;
    const parentRemaining = paymentAttempt.amountMinor - parentRefundedAlready;
    if (input.amountMinor > parentRemaining) {
      throw new AppError(
        "CONFLICT",
        `Requested refund (${input.amountMinor}) exceeds remaining refundable balance (${Math.max(0, parentRemaining)})`,
      );
    }

    if (input.sellerOrderId) {
      const sellerLocked = await tx.$queryRaw<
        Array<{ id: string; totalMinor: number; shopId: string }>
      >`
        SELECT "id", "totalMinor", "shopId"
        FROM seller_orders
        WHERE "id" = ${input.sellerOrderId} AND "parentOrderId" = ${parentOrder.id}
        FOR UPDATE
      `;
      const sellerOrder = sellerLocked[0];
      if (!sellerOrder) {
        throw new AppError("NOT_FOUND", "Seller order not found on this parent order");
      }

      const sellerRefunds = await tx.refund.aggregate({
        where: {
          sellerOrderId: sellerOrder.id,
          status: { in: ["REQUESTED", "PENDING", "SUCCEEDED"] },
        },
        _sum: { amountMinor: true },
      });
      const sellerRemaining = sellerOrder.totalMinor - (sellerRefunds._sum.amountMinor ?? 0);
      if (input.amountMinor > sellerRemaining) {
        throw new AppError(
          "CONFLICT",
          `Requested refund exceeds seller order refundable balance (${Math.max(0, sellerRemaining)})`,
        );
      }
    }

    const refund = await tx.refund.create({
      data: {
        parentOrderId: parentOrder.id,
        sellerOrderId: input.sellerOrderId ?? null,
        paymentAttemptId: paymentAttempt.id,
        requestedByUserId: input.requestedByUserId,
        approvedByUserId: input.approvedByUserId,
        amountMinor: input.amountMinor,
        currency: parentOrder.currency,
        reason: input.reason,
        status: "PENDING",
        idempotencyKey: input.idempotencyKey,
      },
    });

    return {
      refund,
      providerPaymentId: paymentAttempt.providerPaymentId,
      paymentAmountMinor: paymentAttempt.amountMinor,
    };
  });

  // External provider API call runs strictly outside open DB transactions
  const providerOutcome = await provider.createRefund({
    providerPaymentId: reserved.providerPaymentId,
    amountMinor: input.amountMinor,
    reason: input.reason,
  });

  const finalized = await prisma.$transaction(async (tx) => {
    const savedRefund = await tx.refund.update({
      where: { id: reserved.refund.id },
      data: {
        status: providerOutcome.status,
        providerRefundId: providerOutcome.providerRefundId,
        failureReason: providerOutcome.failureReason ?? null,
      },
    });

    if (providerOutcome.status === "SUCCEEDED") {
      const totalSucceeded = await tx.refund.aggregate({
        where: { parentOrderId: input.parentOrderId, status: "SUCCEEDED" },
        _sum: { amountMinor: true },
      });
      const sumParent = totalSucceeded._sum.amountMinor ?? 0;
      const fullyRefunded = sumParent >= reserved.paymentAmountMinor;

      await tx.parentOrder.update({
        where: { id: input.parentOrderId },
        data: {
          paymentStatus: fullyRefunded ? "REFUNDED" : "PARTIALLY_REFUNDED",
        },
      });

      if (input.sellerOrderId) {
        const so = await tx.sellerOrder.findUniqueOrThrow({
          where: { id: input.sellerOrderId },
        });
        const soRefunds = await tx.refund.aggregate({
          where: { sellerOrderId: so.id, status: "SUCCEEDED" },
          _sum: { amountMinor: true },
        });
        const sumSeller = soRefunds._sum.amountMinor ?? 0;
        const fullSellerRefund = sumSeller >= so.totalMinor;

        await tx.sellerOrder.update({
          where: { id: so.id },
          data: {
            refundStatus: fullSellerRefund ? "REFUNDED" : "PARTIALLY_REFUNDED",
            ...(fullSellerRefund ? { settlementStatus: "REVERSED" } : {}),
          },
        });

        const chargeEntry = await tx.commissionEntry.findFirst({
          where: { sellerOrderId: so.id, type: "CHARGE" },
        });
        if (chargeEntry) {
          const reversedFee = calculateBpsMinor(input.amountMinor, chargeEntry.commissionBps);
          await tx.commissionEntry.create({
            data: {
              sellerOrderId: so.id,
              shopId: so.shopId,
              grossMinor: -input.amountMinor,
              commissionBps: chargeEntry.commissionBps,
              commissionMinor: -reversedFee,
              type: "REVERSAL",
              note: `Simulated commission reversal for refund ${savedRefund.id}`,
            },
          });
          await tx.settlementEntry.create({
            data: {
              sellerOrderId: so.id,
              shopId: so.shopId,
              netMinor: -(input.amountMinor - reversedFee),
              currency: so.currency,
              status: "REVERSED",
              note: `Simulated settlement adjustment for refund ${savedRefund.id}`,
            },
          });
        }
      }
    }

    await recordAuditEntry(tx, {
      actorUserId: input.approvedByUserId,
      scopeType: input.sellerOrderId ? "SHOP" : "PLATFORM",
      action: `refund.${providerOutcome.status.toLowerCase()}`,
      targetType: "Refund",
      targetId: savedRefund.id,
      metadata: {
        parentOrderId: input.parentOrderId,
        sellerOrderId: input.sellerOrderId ?? null,
        amountMinor: input.amountMinor,
      },
      requestId: input.requestId,
      ipAddress: input.ipAddress,
    });

    return savedRefund;
  });

  return { refund: finalized, idempotentReplay: false };
}
