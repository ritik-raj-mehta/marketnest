import { idempotencyKeySchema } from "@marketnest/contracts";
import type { Prisma, PrismaClient } from "@prisma/client";
import crypto from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import type { AppConfig } from "../../config/env.js";
import { AppError } from "../../lib/errors.js";
import type { Logger } from "../../lib/logger.js";
import { requireAuth, requirePlatformCapability } from "../../middleware/auth.js";
import { commitSuccessfulOrderCapture } from "../checkout/service.js";
import { requireShopCapability } from "../permissions/service.js";
import type { PaymentProvider } from "./provider.js";
import { executeAuthorizedRefund } from "./refunds.js";

const razorpayVerifySchema = z.object({
  razorpayOrderId: z.string().trim().min(1),
  razorpayPaymentId: z.string().trim().min(1),
  razorpaySignature: z.string().trim().min(1),
});

const refundRequestSchema = z.object({
  amountMinor: z.number().int().positive(),
  reason: z.string().trim().min(4).max(300),
  idempotencyKey: idempotencyKeySchema,
});

export function createPaymentsRouter(
  prisma: PrismaClient,
  config: AppConfig,
  provider: PaymentProvider,
): Router {
  const router = Router();

  router.post("/checkout/:attemptId/razorpay-order", requireAuth, async (req, res, next) => {
    try {
      if (config.PAYMENTS_MODE !== "razorpay_test") {
        return next(
          new AppError("VALIDATION_ERROR", "Razorpay order creation requires PAYMENTS_MODE=razorpay_test"),
        );
      }

      const attemptId = String(req.params.attemptId || "");
      const attempt = await prisma.checkoutAttempt.findFirst({
        where: { id: attemptId, userId: req.auth!.user.id },
        include: { paymentAttempts: { orderBy: { createdAt: "desc" }, take: 1 } },
      });
      if (!attempt || !attempt.paymentAttempts[0]) {
        return next(new AppError("NOT_FOUND", "Checkout attempt not found"));
      }
      const payAttempt = attempt.paymentAttempts[0];
      if (payAttempt.providerOrderId) {
        res.json({
          providerOrderId: payAttempt.providerOrderId,
          amountMinor: payAttempt.amountMinor,
          currency: payAttempt.currency,
          keyId: config.RAZORPAY_KEY_ID,
        });
        return;
      }

      // External Razorpay API call runs outside any open DB transaction
      const rzpOrder = await provider.createOrder({
        amountMinor: payAttempt.amountMinor,
        currency: payAttempt.currency,
        receipt: `chk_${attempt.id.slice(-12)}`,
        notes: { checkoutAttemptId: attempt.id, userId: req.auth!.user.id },
      });

      await prisma.paymentAttempt.update({
        where: { id: payAttempt.id },
        data: {
          providerOrderId: rzpOrder.providerOrderId,
          status: "PENDING_PROVIDER",
        },
      });

      res.status(201).json({
        providerOrderId: rzpOrder.providerOrderId,
        amountMinor: rzpOrder.amountMinor,
        currency: rzpOrder.currency,
        keyId: config.RAZORPAY_KEY_ID,
        notice: "Demo — no real payments",
      });
    } catch (err) {
      next(err);
    }
  });

  router.post("/checkout/:attemptId/razorpay-verify", requireAuth, async (req, res, next) => {
    try {
      if (config.PAYMENTS_MODE !== "razorpay_test") {
        return next(
          new AppError("VALIDATION_ERROR", "Razorpay callback verification requires PAYMENTS_MODE=razorpay_test"),
        );
      }

      const attemptId = String(req.params.attemptId || "");
      const input = razorpayVerifySchema.parse(req.body);
      const userId = req.auth!.user.id;

      const attempt = await prisma.checkoutAttempt.findFirst({
        where: { id: attemptId, userId },
        include: { paymentAttempts: { orderBy: { createdAt: "desc" }, take: 1 } },
      });
      if (!attempt || !attempt.paymentAttempts[0]) {
        return next(new AppError("NOT_FOUND", "Checkout attempt not found"));
      }
      const payAttempt = attempt.paymentAttempts[0];
      if (payAttempt.providerOrderId !== input.razorpayOrderId) {
        return next(new AppError("PAYMENT_VERIFICATION_FAILED", "Order ID mismatch"));
      }

      const validSig = provider.verifyClientCallbackSignature({
        providerOrderId: input.razorpayOrderId,
        providerPaymentId: input.razorpayPaymentId,
        signature: input.razorpaySignature,
      });
      if (!validSig) {
        return next(new AppError("PAYMENT_VERIFICATION_FAILED", "Invalid payment callback signature"));
      }

      // Re-verify captured amount & currency directly with Razorpay API outside DB transaction
      const remotePayments = await provider.fetchOrderPayments(input.razorpayOrderId);
      const matched = remotePayments.find(
        (p) =>
          p.providerPaymentId === input.razorpayPaymentId &&
          p.status === "captured" &&
          p.amountMinor === payAttempt.amountMinor &&
          p.currency === payAttempt.currency,
      );
      if (!matched) {
        return next(
          new AppError("PAYMENT_VERIFICATION_FAILED", "Provider has not confirmed capture matching order total"),
        );
      }

      const outcome = await prisma.$transaction((tx) =>
        commitSuccessfulOrderCapture(tx, {
          checkoutAttemptId: attempt.id,
          paymentAttemptId: payAttempt.id,
          providerPaymentId: input.razorpayPaymentId,
          isCod: false,
          now: new Date(),
          clearCartUserId: userId,
        }),
      );

      res.json({ verified: true, ...outcome });
    } catch (err) {
      next(err);
    }
  });

  router.post("/attempts/:paymentAttemptId/reconcile", requireAuth, async (req, res, next) => {
    try {
      const paymentAttemptId = String(req.params.paymentAttemptId || "");
      const attempt = await prisma.paymentAttempt.findUnique({
        where: { id: paymentAttemptId },
      });
      if (!attempt) {
        return next(new AppError("NOT_FOUND", "Payment attempt not found"));
      }
      const isAdmin =
        req.auth!.user.platformRole === "SUPER_ADMIN" || req.auth!.user.platformRole === "SUPPORT";
      if (attempt.userId !== req.auth!.user.id && !isAdmin) {
        return next(new AppError("FORBIDDEN", "Access denied"));
      }
      if (!attempt.providerOrderId) {
        return next(new AppError("CONFLICT", "No provider order bound to this attempt"));
      }

      const payments = await provider.fetchOrderPayments(attempt.providerOrderId);
      const captured = payments.find(
        (p) =>
          p.status === "captured" &&
          p.amountMinor === attempt.amountMinor &&
          p.currency === attempt.currency,
      );

      if (captured && attempt.checkoutAttemptId) {
        const result = await prisma.$transaction((tx) =>
          commitSuccessfulOrderCapture(tx, {
            checkoutAttemptId: attempt.checkoutAttemptId!,
            paymentAttemptId: attempt.id,
            providerPaymentId: captured.providerPaymentId,
            isCod: false,
            now: new Date(),
          }),
        );
        res.json({ reconciled: true, status: result.status, parentOrderId: result.parentOrderId });
        return;
      }

      res.json({
        reconciled: false,
        status: attempt.status,
        providerPaymentsCount: payments.length,
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

export function createShopRefundsRouter(prisma: PrismaClient, provider: PaymentProvider): Router {
  const router = Router({ mergeParams: true });

  router.post(
    "/:sellerOrderId/refund",
    requireShopCapability(prisma, "refunds.approve", { requireMfa: true }),
    async (req, res, next) => {
      try {
        const sellerOrderId = String(req.params.sellerOrderId || "");
        const input = refundRequestSchema.parse(req.body);
        const access = req.shopAccess!;

        const sellerOrder = await prisma.sellerOrder.findFirst({
          where: { id: sellerOrderId, shopId: access.shop.id },
        });
        if (!sellerOrder) {
          return next(new AppError("NOT_FOUND", "Seller order not found in this shop"));
        }

        const result = await executeAuthorizedRefund(prisma, provider, {
          parentOrderId: sellerOrder.parentOrderId,
          sellerOrderId: sellerOrder.id,
          requestedByUserId: req.auth!.user.id,
          approvedByUserId: req.auth!.user.id,
          amountMinor: input.amountMinor,
          reason: input.reason,
          idempotencyKey: input.idempotencyKey,
          maxAllowedByRoleMinor: access.role.maxRefundLimitMinor,
          requestId: req.requestId,
          ipAddress: req.ip,
        });

        res.status(result.idempotentReplay ? 200 : 201).json(result);
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}

export function createAdminRefundsRouter(prisma: PrismaClient, provider: PaymentProvider): Router {
  const router = Router();

  router.post(
    "/parent-orders/:parentOrderId/refund",
    requirePlatformCapability("payments.diagnostics"),
    async (req, res, next) => {
      try {
        const parentOrderId = String(req.params.parentOrderId || "");
        const input = refundRequestSchema.parse(req.body);
        const result = await executeAuthorizedRefund(prisma, provider, {
          parentOrderId,
          sellerOrderId: null,
          requestedByUserId: req.auth!.user.id,
          approvedByUserId: req.auth!.user.id,
          amountMinor: input.amountMinor,
          reason: input.reason,
          idempotencyKey: input.idempotencyKey,
          requestId: req.requestId,
          ipAddress: req.ip,
        });
        res.status(result.idempotentReplay ? 200 : 201).json(result);
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}

export function createRazorpayWebhookRouter(
  prisma: PrismaClient,
  provider: PaymentProvider,
  logger: Logger,
): Router {
  const router = Router();

  router.post("/", async (req, res, next) => {
    try {
      const signature = req.header("x-razorpay-signature") || "";
      const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);

      if (rawBody.length === 0 || !provider.verifyWebhookSignature(rawBody, signature)) {
        logger.warn("Rejected webhook with invalid signature", { requestId: req.requestId });
        return next(new AppError("PAYMENT_VERIFICATION_FAILED", "Invalid webhook signature"));
      }

      let payload: Record<string, unknown>;
      try {
        payload = JSON.parse(rawBody.toString("utf8")) as Record<string, unknown>;
      } catch {
        return next(new AppError("VALIDATION_ERROR", "Malformed JSON webhook body"));
      }

      const eventType = typeof payload.event === "string" ? payload.event : "unknown";
      const headerEventId = req.header("x-razorpay-event-id");
      const fallbackHash = crypto.createHash("sha256").update(rawBody).digest("hex").slice(0, 24);
      const eventId = headerEventId && headerEventId.trim() ? headerEventId.trim() : `hash_${fallbackHash}`;

      // Persist ProviderEvent BEFORE acknowledging success; unique index enforces deduplication
      let isDuplicate = false;
      try {
        await prisma.providerEvent.create({
          data: {
            provider: "razorpay",
            eventId,
            eventType,
            signatureValid: true,
            payloadJson: payload as Prisma.InputJsonValue,
            processingStatus: "RECEIVED",
          },
        });
      } catch (err) {
        const prismaErr = err as { code?: string };
        if (prismaErr?.code === "P2002") {
          isDuplicate = true;
        } else {
          throw err;
        }
      }

      if (isDuplicate) {
        res.status(200).json({ ok: true, deduplicated: true });
        return;
      }

      const paymentEntity = (
        (payload.payload as { payment?: { entity?: Record<string, unknown> } })?.payment?.entity ?? null
      );
      const refundEntity = (
        (payload.payload as { refund?: { entity?: Record<string, unknown> } })?.refund?.entity ?? null
      );

      if (eventType === "payment.captured" && paymentEntity) {
        const providerOrderId = String(paymentEntity.order_id || "");
        const providerPaymentId = String(paymentEntity.id || "");
        const amountMinor = Number(paymentEntity.amount || 0);
        const currency = String(paymentEntity.currency || "");

        const attempt = await prisma.paymentAttempt.findUnique({
          where: { providerOrderId },
        });

        if (
          attempt &&
          attempt.checkoutAttemptId &&
          attempt.amountMinor === amountMinor &&
          attempt.currency === currency
        ) {
          await prisma.$transaction((tx) =>
            commitSuccessfulOrderCapture(tx, {
              checkoutAttemptId: attempt.checkoutAttemptId!,
              paymentAttemptId: attempt.id,
              providerPaymentId,
              isCod: false,
              now: new Date(),
            }),
          );
        }
      } else if (eventType === "payment.failed" && paymentEntity) {
        const providerOrderId = String(paymentEntity.order_id || "");
        const attempt = await prisma.paymentAttempt.findUnique({
          where: { providerOrderId },
        });
        if (attempt && attempt.status !== "CAPTURED" && attempt.status !== "REFUND_REQUIRED_LATE") {
          await prisma.paymentAttempt.update({
            where: { id: attempt.id },
            data: {
              status: "FAILED",
              failureReason: String(paymentEntity.error_description || "Provider payment failed"),
            },
          });
        }
      } else if ((eventType === "refund.processed" || eventType === "refund.failed") && refundEntity) {
        const providerRefundId = String(refundEntity.id || "");
        const existingRefund = await prisma.refund.findUnique({
          where: { providerRefundId },
        });
        if (existingRefund && existingRefund.status !== "SUCCEEDED") {
          await prisma.refund.update({
            where: { id: existingRefund.id },
            data: {
              status: eventType === "refund.processed" ? "SUCCEEDED" : "FAILED",
            },
          });
        }
      }

      await prisma.providerEvent.update({
        where: { provider_eventId: { provider: "razorpay", eventId } },
        data: { processingStatus: "PROCESSED", processedAt: new Date() },
      });

      res.status(200).json({ ok: true, processed: true });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
