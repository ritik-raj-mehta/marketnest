"use client";

import { formatInrMinor } from "@marketnest/contracts";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Badge, Button, Card, FormField } from "@/components/ui";
import { useIdentity } from "@/features/auth/use-session";
import { apiRequest } from "@/lib/api-client";

interface AddressOption {
  id: string;
  label: string;
  fullName: string;
  line1: string;
  city: string;
  state: string;
  postalCode: string;
  isDefault: boolean;
}

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => { open(): void };
  }
}

function previewCheckoutTotals(subtotalMinor: number, rawCoupon: string) {
  const code = rawCoupon.trim().toUpperCase();
  let discountMinor = 0;
  let couponLabel: string | null = null;
  if (code === "CRAFT10" && subtotalMinor > 0) {
    discountMinor = Math.min(50_000, Math.round(subtotalMinor * 0.1));
    couponLabel = "CRAFT10 (10% off up to ₹500)";
  } else if (code === "WELCOME100" && subtotalMinor >= 99_900) {
    discountMinor = 10_000;
    couponLabel = "WELCOME100 (₹100 off orders ≥ ₹999)";
  }
  const shippingMinor = subtotalMinor === 0 ? 0 : subtotalMinor >= 99_900 ? 0 : 7_900;
  const totalMinor = Math.max(0, subtotalMinor - discountMinor + shippingMinor);
  return { discountMinor, shippingMinor, totalMinor, couponLabel };
}

function loadRazorpayCheckoutScript(): Promise<boolean> {
  if (typeof window === "undefined") return Promise.resolve(false);
  if (window.Razorpay) return Promise.resolve(true);
  return new Promise((resolve) => {
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.async = true;
    script.onload = () => resolve(Boolean(window.Razorpay));
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

export default function CheckoutPage() {
  const router = useRouter();
  const { identity, isLoading } = useIdentity();
  const [selectedAddressId, setSelectedAddressId] = useState("");
  const [couponCode, setCouponCode] = useState("");
  const [paymentOutcome, setPaymentOutcome] = useState<
    "SUCCEED" | "FAIL" | "COD_SIMULATED" | "LATE_AFTER_EXPIRY"
  >("SUCCEED");
  const [idempotencyKey, setIdempotencyKey] = useState(
    () => `chk-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
  );
  const [failedOrderId, setFailedOrderId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [pendingReconcile, setPendingReconcile] = useState<{
    paymentAttemptId: string;
    orderId: string;
  } | null>(null);

  const addressesQuery = useQuery({
    queryKey: ["identity", "addresses"],
    enabled: Boolean(identity),
    queryFn: () => apiRequest<{ addresses: AddressOption[] }>("/api/v1/identity/addresses"),
  });

  const cartQuery = useQuery({
    queryKey: ["cart"],
    enabled: Boolean(identity),
    queryFn: () =>
      apiRequest<{
        items: Array<{ id: string; title: string; quantity: number; lineSubtotalMinor: number }>;
        subtotalMinor: number;
      }>("/api/v1/cart"),
  });

  useEffect(() => {
    if (!selectedAddressId && addressesQuery.data?.addresses.length) {
      const def =
        addressesQuery.data.addresses.find((a) => a.isDefault) ??
        addressesQuery.data.addresses[0]!;
      setSelectedAddressId(def.id);
    }
  }, [addressesQuery.data, selectedAddressId]);

  if (isLoading) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6">
        <p className="text-sm text-[#526059]">Preparing checkout...</p>
      </div>
    );
  }

  if (!identity) {
    return (
      <div className="mx-auto max-w-md space-y-4 px-4 py-10 sm:px-6">
        <h1 className="text-2xl font-semibold text-[#163A32]">Checkout</h1>
        <Card className="p-6 text-sm text-[#526059]">
          Please{" "}
          <Link href="/auth/login" className="font-medium text-[#163A32] underline">
            sign in
          </Link>{" "}
          to complete sandbox checkout.
        </Card>
      </div>
    );
  }

  const paymentsMode = identity.capabilities.paymentsMode;
  const subtotalMinor = cartQuery.data?.subtotalMinor ?? 0;
  const preview = previewCheckoutTotals(subtotalMinor, couponCode);

  async function handleCheckoutSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setErrorMsg(null);
    setFailedOrderId(null);
    setSubmitting(true);
    let createdOrderId: string | null = null;
    try {
      const attempt = await apiRequest<{
        checkoutAttempt: { id: string };
        paymentAttempt: { id: string };
        parentOrder: { id: string };
      }>("/api/v1/checkout/attempts", {
        method: "POST",
        body: JSON.stringify({
          addressId: selectedAddressId,
          idempotencyKey,
          couponCode: couponCode.trim() || undefined,
        }),
      });
      createdOrderId = attempt.parentOrder.id;

      if (paymentsMode === "razorpay_test" && paymentOutcome !== "COD_SIMULATED") {
        const orderRes = await apiRequest<{
          providerOrderId: string;
          amountMinor: number;
          currency: string;
          keyId: string;
        }>(`/api/v1/payments/checkout/${attempt.checkoutAttempt.id}/razorpay-order`, {
          method: "POST",
          body: JSON.stringify({}),
        });

        const loaded = await loadRazorpayCheckoutScript();
        if (!loaded || !window.Razorpay) {
          setPendingReconcile({
            paymentAttemptId: attempt.paymentAttempt.id,
            orderId: attempt.parentOrder.id,
          });
          setErrorMsg(
            "Could not load Razorpay Test Checkout modal (network offline/blocked). You can reconcile or inspect your order safely.",
          );
          return;
        }

        const rzp = new window.Razorpay({
          key: orderRes.keyId,
          amount: orderRes.amountMinor,
          currency: orderRes.currency,
          name: "MarketNest (Demo — no real payments)",
          description: "Sandbox test order — use Razorpay test credentials only",
          order_id: orderRes.providerOrderId,
          handler: async (resp: {
            razorpay_order_id: string;
            razorpay_payment_id: string;
            razorpay_signature: string;
          }) => {
            try {
              const verified = await apiRequest<{ parentOrderId: string }>(
                `/api/v1/payments/checkout/${attempt.checkoutAttempt.id}/razorpay-verify`,
                {
                  method: "POST",
                  body: JSON.stringify({
                    razorpayOrderId: resp.razorpay_order_id,
                    razorpayPaymentId: resp.razorpay_payment_id,
                    razorpaySignature: resp.razorpay_signature,
                  }),
                },
              );
              router.push(`/orders/${verified.parentOrderId}`);
            } catch (verifyErr) {
              setPendingReconcile({
                paymentAttemptId: attempt.paymentAttempt.id,
                orderId: attempt.parentOrder.id,
              });
              setErrorMsg(
                verifyErr instanceof Error
                  ? verifyErr.message
                  : "Verification pending; retry reconciliation.",
              );
            }
          },
          modal: {
            ondismiss: () => {
              setPendingReconcile({
                paymentAttemptId: attempt.paymentAttempt.id,
                orderId: attempt.parentOrder.id,
              });
              setErrorMsg("Razorpay Test modal closed before capture.");
            },
          },
        });
        rzp.open();
        return;
      }

      const paid = await apiRequest<{ order: { id: string } }>(
        `/api/v1/checkout/attempts/${attempt.checkoutAttempt.id}/simulate-pay`,
        {
          method: "POST",
          body: JSON.stringify({ outcome: paymentOutcome }),
        },
      );
      router.push(`/orders/${paid.order.id}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Checkout could not complete";
      if (paymentOutcome === "FAIL" && createdOrderId && msg.includes("402")) {
        setFailedOrderId(createdOrderId);
        setIdempotencyKey(`chk-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);
        setErrorMsg("Simulated payment failed — inventory reservation was released.");
        return;
      }
      setErrorMsg(msg);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleReconcileAttempt() {
    if (!pendingReconcile) return;
    setErrorMsg(null);
    try {
      const res = await apiRequest<{ reconciled: boolean; parentOrderId?: string }>(
        `/api/v1/payments/${pendingReconcile.paymentAttemptId}/reconcile`,
        { method: "POST", body: JSON.stringify({}) },
      );
      if (res.reconciled && res.parentOrderId) {
        router.push(`/orders/${res.parentOrderId}`);
      } else {
        setErrorMsg("No captured Razorpay test payment reported yet for this attempt.");
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Reconciliation failed");
    }
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6 px-4 py-10 sm:px-6">
      <div>
        <Badge tone="accent">Demo — no real payments</Badge>
        <h1 className="mt-1 text-2xl font-semibold text-[#163A32]">Sandbox Checkout</h1>
        <p className="text-xs text-[#526059]">
          Inventory is reserved atomically for 15 minutes during checkout. Never enter real card
          numbers or UPI PINs.
        </p>
      </div>

      {errorMsg ? (
        <div role="alert" className="rounded-lg border border-[#F2C0C0] bg-[#FCEAEA] p-3 text-sm text-[#911E1E]">
          {errorMsg}
          {failedOrderId ? (
            <div className="mt-2">
              <Link
                href={`/orders/${failedOrderId}`}
                className="inline-flex min-h-9 items-center text-xs font-semibold underline"
              >
                View Failed Order
              </Link>
            </div>
          ) : null}
          {pendingReconcile ? (
            <div className="mt-2 flex flex-wrap gap-2">
              <Button size="sm" variant="secondary" onClick={handleReconcileAttempt}>
                Reconcile Payment Status
              </Button>
              <Link
                href={`/orders/${pendingReconcile.orderId}`}
                className="inline-flex min-h-9 items-center text-xs font-semibold underline"
              >
                Inspect Order Record
              </Link>
            </div>
          ) : null}
        </div>
      ) : null}

      <form onSubmit={handleCheckoutSubmit} className="grid gap-6 md:grid-cols-12">
        <div className="space-y-6 md:col-span-7">
          <Card className="space-y-4 p-6">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold text-[#1B2420]">1. Delivery Address</h2>
              <Link href="/account" className="text-xs font-medium text-[#163A32] underline">
                Add address
              </Link>
            </div>
            {(addressesQuery.data?.addresses ?? []).length === 0 ? (
              <p className="text-sm text-[#8F5600]">
                No saved addresses yet. Add a delivery address on your Account page first.
              </p>
            ) : (
              <div className="space-y-2">
                {(addressesQuery.data?.addresses ?? []).map((addr) => (
                  <label
                    key={addr.id}
                    className="flex cursor-pointer items-start gap-3 rounded-lg border border-[#E3DACB] p-3 text-sm"
                  >
                    <input
                      type="radio"
                      name="address"
                      checked={selectedAddressId === addr.id}
                      onChange={() => setSelectedAddressId(addr.id)}
                      className="mt-1"
                    />
                    <span>
                      <strong className="text-[#1B2420]">
                        {addr.label} — {addr.fullName}
                      </strong>
                      <span className="block text-xs text-[#526059]">
                        {addr.line1}, {addr.city}, {addr.state} {addr.postalCode}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
            )}
          </Card>

          <Card className="space-y-4 p-6">
            <h2 className="text-lg font-semibold text-[#1B2420]">
              2. Payment Method ({paymentsMode === "razorpay_test" ? "Razorpay Test Mode" : "Simulator"})
            </h2>
            <p className="text-xs text-[#526059]">
              {paymentsMode === "razorpay_test"
                ? "Razorpay Test Mode active: launches Razorpay Test Checkout modal (only sandbox-supported test methods enabled)."
                : "Deterministic Simulator active. Choose a test payment outcome below."}
            </p>
            <div className="space-y-2 text-sm">
              <label className="flex items-center gap-2">
                <input
                  type="radio"
                  name="outcome"
                  checked={paymentOutcome === "SUCCEED"}
                  onChange={() => setPaymentOutcome("SUCCEED")}
                />
                <span>
                  {paymentsMode === "razorpay_test"
                    ? "Razorpay Test Checkout (Verified Callback + Webhook)"
                    : "Simulated Card/UPI Success (Instant Capture)"}
                </span>
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="radio"
                  name="outcome"
                  checked={paymentOutcome === "COD_SIMULATED"}
                  onChange={() => setPaymentOutcome("COD_SIMULATED")}
                />
                <span>Simulated Cash-on-Delivery (COD)</span>
              </label>
              {paymentsMode === "simulator" ? (
                <>
                  <label className="flex items-center gap-2">
                    <input
                      type="radio"
                      name="outcome"
                      checked={paymentOutcome === "FAIL"}
                      onChange={() => setPaymentOutcome("FAIL")}
                    />
                    <span>Simulate Payment Failure (Releases Stock Reservation)</span>
                  </label>
                  <label className="flex items-center gap-2">
                    <input
                      type="radio"
                      name="outcome"
                      checked={paymentOutcome === "LATE_AFTER_EXPIRY"}
                      onChange={() => setPaymentOutcome("LATE_AFTER_EXPIRY")}
                    />
                    <span>Simulate Late Payment Exception (Routes to Safe Refund Review)</span>
                  </label>
                </>
              ) : null}
            </div>
          </Card>
        </div>

        <Card className="h-fit space-y-4 p-6 md:col-span-5">
          <h2 className="text-lg font-semibold text-[#1B2420]">Order Review</h2>
          <div className="space-y-2 text-sm">
            {(cartQuery.data?.items ?? []).map((item) => (
              <div key={item.id} className="flex justify-between">
                <span className="text-[#526059]">
                  {item.title} × {item.quantity}
                </span>
                <span className="font-medium text-[#1B2420]">
                  {formatInrMinor(item.lineSubtotalMinor)}
                </span>
              </div>
            ))}
          </div>
          <div className="border-t border-[#E3DACB] pt-3">
            <FormField
              id="chk-coupon"
              label="Promo code (optional)"
              hint="Try CRAFT10 or WELCOME100"
              value={couponCode}
              onChange={(e) => setCouponCode(e.target.value)}
              placeholder="CRAFT10"
            />
            {preview.couponLabel ? (
              <p className="mt-1 text-xs font-medium text-[#1B6B43]">Applied: {preview.couponLabel}</p>
            ) : null}
          </div>
          <div className="space-y-1.5 border-t border-[#E3DACB] pt-3 text-sm">
            <div className="flex justify-between text-[#526059]">
              <span>Subtotal</span>
              <span>{formatInrMinor(subtotalMinor)}</span>
            </div>
            {preview.discountMinor > 0 ? (
              <div className="flex justify-between text-[#1B6B43]">
                <span>Promo discount</span>
                <span>-{formatInrMinor(preview.discountMinor)}</span>
              </div>
            ) : null}
            <div className="flex justify-between text-[#526059]">
              <span>Delivery ({subtotalMinor >= 99_900 ? "Free ≥ ₹999" : "Standard"})</span>
              <span>{formatInrMinor(preview.shippingMinor)}</span>
            </div>
          </div>
          <div className="flex justify-between border-t border-[#E3DACB] pt-3 text-base font-bold text-[#163A32]">
            <span>Estimated Total</span>
            <span>{formatInrMinor(preview.totalMinor)}</span>
          </div>
          <Button
            type="submit"
            disabled={submitting || !selectedAddressId || (cartQuery.data?.items.length ?? 0) === 0}
            className="w-full"
          >
            {submitting ? "Processing sandbox checkout..." : "Place Sandbox Order"}
          </Button>
        </Card>
      </form>
    </div>
  );
}
