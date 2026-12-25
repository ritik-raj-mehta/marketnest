"use client";

import { formatInrMinor } from "@marketnest/contracts";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { Badge, Button, Card } from "@/components/ui";
import { useIdentity } from "@/features/auth/use-session";
import { apiRequest } from "@/lib/api-client";

interface CartItemView {
  id: string;
  variantId: string;
  quantity: number;
  unitPriceMinor: number;
  lineSubtotalMinor: number;
  availableStock: number;
  title: string;
  variantTitle: string;
  sku: string;
  productId: string;
  imageUrl: string;
  shop: { id: string; slug: string; name: string };
}

export default function CartPage() {
  const { identity, isLoading } = useIdentity();
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const cartQuery = useQuery({
    queryKey: ["cart"],
    enabled: Boolean(identity),
    queryFn: () =>
      apiRequest<{ items: CartItemView[]; subtotalMinor: number; currency: string }>("/api/v1/cart"),
  });

  if (isLoading) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6">
        <p className="text-sm text-[#526059]">Loading shopping cart...</p>
      </div>
    );
  }

  if (!identity) {
    return (
      <div className="mx-auto max-w-md space-y-4 px-4 py-10 sm:px-6">
        <h1 className="text-2xl font-semibold text-[#163A32]">Shopping Cart</h1>
        <Card className="space-y-4 p-6">
          <p className="text-sm text-[#526059]">
            Sign in to view your saved cart items and proceed to sandbox checkout.
          </p>
          <Link
            href="/auth/login"
            className="inline-flex min-h-11 items-center rounded-lg bg-[#163A32] px-4 text-sm font-medium text-white"
          >
            Sign in
          </Link>
        </Card>
      </div>
    );
  }

  async function updateQty(itemId: string, nextQty: number) {
    setErrorMsg(null);
    try {
      if (nextQty <= 0) {
        await apiRequest(`/api/v1/cart/items/${itemId}`, { method: "DELETE" });
      } else {
        await apiRequest(`/api/v1/cart/items/${itemId}`, {
          method: "PATCH",
          body: JSON.stringify({ quantity: nextQty }),
        });
      }
      await cartQuery.refetch();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not update item");
    }
  }

  const items = cartQuery.data?.items ?? [];

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-4 py-10 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <Badge tone="accent">Demo — no real payments</Badge>
          <h1 className="mt-1 text-2xl font-semibold text-[#163A32]">Shopping Cart</h1>
        </div>
        <Link href="/marketplace" className="text-sm font-medium text-[#163A32] underline">
          Continue browsing
        </Link>
      </div>

      {errorMsg ? (
        <div role="alert" className="rounded-lg border border-[#F2C0C0] bg-[#FCEAEA] p-3 text-sm text-[#911E1E]">
          {errorMsg}
        </div>
      ) : null}

      {items.length === 0 ? (
        <Card className="space-y-4 p-8 text-center">
          <p className="text-sm text-[#526059]">Your cart is currently empty.</p>
          <Link
            href="/marketplace"
            className="inline-flex min-h-11 items-center rounded-lg bg-[#163A32] px-5 text-sm font-medium text-white"
          >
            Browse Marketplace
          </Link>
        </Card>
      ) : (
        <div className="grid gap-6 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-8">
            {items.map((item) => (
              <Card key={item.id} className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center">
                <img
                  src={item.imageUrl}
                  alt={item.title}
                  className="h-24 w-24 shrink-0 rounded-lg object-cover bg-[#F2ECE1]"
                />
                <div className="flex-1 space-y-1">
                  <Link
                    href={`/stores/${item.shop.slug}`}
                    className="text-xs font-medium text-[#C2562D] hover:underline"
                  >
                    {item.shop.name}
                  </Link>
                  <Link href={`/products/${item.productId}`} className="block font-semibold text-[#1B2420]">
                    {item.title}
                  </Link>
                  <p className="text-xs text-[#526059]">
                    {item.variantTitle} • {formatInrMinor(item.unitPriceMinor)} each
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    aria-label={`Decrease quantity for ${item.title}`}
                    onClick={() => updateQty(item.id, item.quantity - 1)}
                  >
                    -
                  </Button>
                  <span className="min-w-8 text-center text-sm font-medium">{item.quantity}</span>
                  <Button
                    size="sm"
                    variant="secondary"
                    aria-label={`Increase quantity for ${item.title}`}
                    onClick={() => updateQty(item.id, item.quantity + 1)}
                    disabled={item.quantity >= item.availableStock}
                  >
                    +
                  </Button>
                </div>
                <div className="text-right">
                  <p className="font-semibold text-[#163A32]">
                    {formatInrMinor(item.lineSubtotalMinor)}
                  </p>
                  <button
                    type="button"
                    onClick={() => updateQty(item.id, 0)}
                    className="text-xs text-[#911E1E] hover:underline"
                  >
                    Remove
                  </button>
                </div>
              </Card>
            ))}
          </div>

          <Card className="h-fit space-y-4 p-6 lg:col-span-4">
            <h2 className="text-lg font-semibold text-[#1B2420]">Order Summary</h2>
            <div className="flex justify-between text-sm">
              <span className="text-[#526059]">Items subtotal</span>
              <span className="font-semibold text-[#1B2420]">
                {formatInrMinor(cartQuery.data?.subtotalMinor ?? 0)}
              </span>
            </div>
            <p className="text-xs text-[#526059]">
              Free delivery per storefront on orders ₹999.00+; ₹79.00 per shop otherwise.
            </p>
            <Link
              href="/checkout"
              className="flex min-h-11 w-full items-center justify-center rounded-lg bg-[#163A32] px-4 text-sm font-medium text-white hover:bg-[#0F2A24]"
            >
              Proceed to Sandbox Checkout
            </Link>
          </Card>
        </div>
      )}
    </div>
  );
}
