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

export default function CheckoutPage() {
  const router = useRouter();
  const { identity, isLoading } = useIdentity();
  const [selectedAddressId, setSelectedAddressId] = useState("");
  const [couponCode, setCouponCode] = useState("");
  const [paymentOutcome, setPaymentOutcome] = useState<"SUCCEED" | "FAIL" | "COD_SIMULATED">(
    "SUCCEED",
  );
  const [idempotencyKey] = useState(
    () => `chk-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
  );
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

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
          Please <Link href="/auth/login" className="font-medium text-[#163A32] underline">sign in</Link> to complete sandbox checkout.
        </Card>
      </div>
    );
  }

  async function handleCheckoutSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const attempt = await apiRequest<{
        checkoutAttempt: { id: string };
        parentOrder: { id: string };
      }>("/api/v1/checkout/attempts", {
        method: "POST",
        body: JSON.stringify({
          addressId: selectedAddressId,
          idempotencyKey,
          couponCode: couponCode.trim() || undefined,
        }),
      });

      const paid = await apiRequest<{ order: { id: string } }>(
        `/api/v1/checkout/attempts/${attempt.checkoutAttempt.id}/simulate-pay`,
        {
          method: "POST",
          body: JSON.stringify({ outcome: paymentOutcome }),
        },
      );
      router.push(`/orders/${paid.order.id}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Checkout could not complete");
    } finally {
      setSubmitting(false);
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
            <h2 className="text-lg font-semibold text-[#1B2420]">2. Sandbox Payment Outcome</h2>
            <p className="text-xs text-[#526059]">
              Simulator mode active. Choose a deterministic test outcome below.
            </p>
            <div className="space-y-2 text-sm">
              <label className="flex items-center gap-2">
                <input
                  type="radio"
                  name="outcome"
                  checked={paymentOutcome === "SUCCEED"}
                  onChange={() => setPaymentOutcome("SUCCEED")}
                />
                <span>Simulated Card/UPI Success (Instant Capture)</span>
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
              <label className="flex items-center gap-2">
                <input
                  type="radio"
                  name="outcome"
                  checked={paymentOutcome === "FAIL"}
                  onChange={() => setPaymentOutcome("FAIL")}
                />
                <span>Simulate Payment Failure (Releases Stock Reservation)</span>
              </label>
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
          </div>
          <div className="flex justify-between border-t border-[#E3DACB] pt-3 text-base font-bold text-[#163A32]">
            <span>Cart Subtotal</span>
            <span>{formatInrMinor(cartQuery.data?.subtotalMinor ?? 0)}</span>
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
