import crypto from "node:crypto";
import Razorpay from "razorpay";
import type { AppConfig } from "../../config/env.js";
import { AppError } from "../../lib/errors.js";

export interface ProviderOrderResult {
  providerOrderId: string;
  amountMinor: number;
  currency: string;
}

export interface ProviderPaymentSnapshot {
  providerPaymentId: string;
  status: "captured" | "authorized" | "failed" | "created";
  amountMinor: number;
  currency: string;
}

export interface ProviderRefundResult {
  providerRefundId: string;
  status: "SUCCEEDED" | "PENDING" | "FAILED";
  failureReason?: string;
}

export interface PaymentProvider {
  readonly mode: "simulator" | "razorpay_test";
  createOrder(input: {
    amountMinor: number;
    currency: string;
    receipt: string;
    notes: Record<string, string>;
  }): Promise<ProviderOrderResult>;
  verifyClientCallbackSignature(input: {
    providerOrderId: string;
    providerPaymentId: string;
    signature: string;
  }): boolean;
  verifyWebhookSignature(rawBody: Buffer, signature: string): boolean;
  fetchOrderPayments(providerOrderId: string): Promise<ProviderPaymentSnapshot[]>;
  createRefund(input: {
    providerPaymentId: string;
    amountMinor: number;
    reason: string;
  }): Promise<ProviderRefundResult>;
}

export class SimulatorPaymentProvider implements PaymentProvider {
  readonly mode = "simulator" as const;
  private readonly webhookSecret: string;

  constructor(webhookSecret: string) {
    this.webhookSecret = webhookSecret;
  }

  async createOrder(input: { amountMinor: number; currency: string; receipt: string }) {
    return {
      providerOrderId: `sim_ord_${crypto.randomBytes(6).toString("hex")}`,
      amountMinor: input.amountMinor,
      currency: input.currency,
    };
  }

  verifyClientCallbackSignature(): boolean {
    return false; // Simulator uses explicit simulate-pay route, never fakes Razorpay callback sigs
  }

  verifyWebhookSignature(rawBody: Buffer, signature: string): boolean {
    if (!this.webhookSecret || !signature) return false;
    const expected = crypto
      .createHmac("sha256", this.webhookSecret)
      .update(rawBody)
      .digest("hex");
    const a = Buffer.from(signature, "utf8");
    const b = Buffer.from(expected, "utf8");
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  async fetchOrderPayments(): Promise<ProviderPaymentSnapshot[]> {
    return [];
  }

  async createRefund(input: { providerPaymentId: string; amountMinor: number; reason: string }) {
    if (input.reason.toUpperCase().includes("SIMULATE_REFUND_FAIL")) {
      return {
        providerRefundId: `sim_rfnd_fail_${crypto.randomBytes(5).toString("hex")}`,
        status: "FAILED" as const,
        failureReason: "Simulated provider refund rejection",
      };
    }
    return {
      providerRefundId: `sim_rfnd_${crypto.randomBytes(6).toString("hex")}`,
      status: "SUCCEEDED" as const,
    };
  }
}

export class RazorpayTestPaymentProvider implements PaymentProvider {
  readonly mode = "razorpay_test" as const;
  private readonly client: Razorpay;
  private readonly keySecret: string;
  private readonly webhookSecret: string;

  constructor(keyId: string, keySecret: string, webhookSecret: string) {
    if (!keyId.startsWith("rzp_test_")) {
      throw new AppError("INTERNAL_ERROR", "Refusing non-test Razorpay key");
    }
    this.client = new Razorpay({ key_id: keyId, key_secret: keySecret });
    this.keySecret = keySecret;
    this.webhookSecret = webhookSecret;
  }

  async createOrder(input: {
    amountMinor: number;
    currency: string;
    receipt: string;
    notes: Record<string, string>;
  }): Promise<ProviderOrderResult> {
    const order = await this.client.orders.create({
      amount: input.amountMinor,
      currency: input.currency,
      receipt: input.receipt,
      notes: input.notes,
    });
    return {
      providerOrderId: order.id,
      amountMinor: Number(order.amount),
      currency: order.currency,
    };
  }

  verifyClientCallbackSignature(input: {
    providerOrderId: string;
    providerPaymentId: string;
    signature: string;
  }): boolean {
    const expected = crypto
      .createHmac("sha256", this.keySecret)
      .update(`${input.providerOrderId}|${input.providerPaymentId}`)
      .digest("hex");
    const a = Buffer.from(input.signature, "utf8");
    const b = Buffer.from(expected, "utf8");
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  verifyWebhookSignature(rawBody: Buffer, signature: string): boolean {
    if (!this.webhookSecret || !signature) return false;
    const expected = crypto
      .createHmac("sha256", this.webhookSecret)
      .update(rawBody)
      .digest("hex");
    const a = Buffer.from(signature, "utf8");
    const b = Buffer.from(expected, "utf8");
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  async fetchOrderPayments(providerOrderId: string): Promise<ProviderPaymentSnapshot[]> {
    const res = await this.client.orders.fetchPayments(providerOrderId);
    const items = (res.items ?? []) as Array<{
      id: string;
      status: string;
      amount: number;
      currency: string;
    }>;
    return items.map((p) => ({
      providerPaymentId: p.id,
      status:
        p.status === "captured"
          ? "captured"
          : p.status === "authorized"
            ? "authorized"
            : p.status === "failed"
              ? "failed"
              : "created",
      amountMinor: Number(p.amount),
      currency: p.currency,
    }));
  }

  async createRefund(input: {
    providerPaymentId: string;
    amountMinor: number;
    reason: string;
  }): Promise<ProviderRefundResult> {
    try {
      const rf = await this.client.payments.refund(input.providerPaymentId, {
        amount: input.amountMinor,
        notes: { reason: input.reason },
      });
      return {
        providerRefundId: rf.id,
        status: rf.status === "processed" ? "SUCCEEDED" : "PENDING",
      };
    } catch (err) {
      return {
        providerRefundId: `rzp_rfnd_err_${Date.now()}`,
        status: "FAILED",
        failureReason: err instanceof Error ? err.message : "Razorpay sandbox refund error",
      };
    }
  }
}

export function createPaymentProvider(config: AppConfig): PaymentProvider {
  if (config.PAYMENTS_MODE === "razorpay_test") {
    return new RazorpayTestPaymentProvider(
      config.RAZORPAY_KEY_ID,
      config.RAZORPAY_KEY_SECRET,
      config.RAZORPAY_WEBHOOK_SECRET || config.CSRF_SECRET,
    );
  }
  return new SimulatorPaymentProvider(config.RAZORPAY_WEBHOOK_SECRET || config.CSRF_SECRET);
}
