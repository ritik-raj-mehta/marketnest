"use client";

import { formatInrMinor } from "@marketnest/contracts";
import { Heart, ShoppingCart } from "lucide-react";
import { useState } from "react";
import { Badge, Button, Card } from "@/components/ui";
import { apiRequest } from "@/lib/api-client";

export interface ProductVariantView {
  id: string;
  title: string;
  sku: string;
  priceMinor: number;
  compareAtPriceMinor: number | null;
  availableStock: number;
}

export function ProductDetailClient({
  productId,
  variants,
}: {
  productId: string;
  variants: ProductVariantView[];
}) {
  const [selectedVariantId, setSelectedVariantId] = useState(variants[0]?.id || "");
  const [quantity, setQuantity] = useState(1);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const selected = variants.find((v) => v.id === selectedVariantId) ?? variants[0];
  if (!selected) return null;

  async function handleAddToCart() {
    setFeedback(null);
    setErrorMsg(null);
    try {
      await apiRequest("/api/v1/cart/items", {
        method: "POST",
        body: JSON.stringify({ variantId: selected!.id, quantity }),
      });
      setFeedback("Added to your shopping cart.");
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Sign in to save items in your cart.",
      );
    }
  }

  async function handleToggleWishlist() {
    setFeedback(null);
    setErrorMsg(null);
    try {
      await apiRequest("/api/v1/wishlist", {
        method: "POST",
        body: JSON.stringify({ productId }),
      });
      setFeedback("Saved to your wishlist.");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Sign in to save wishlist items.");
    }
  }

  return (
    <Card className="space-y-4 p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-2xl font-bold text-[#163A32]">{formatInrMinor(selected.priceMinor)}</p>
        <Badge tone={selected.availableStock > 0 ? "success" : "danger"}>
          {selected.availableStock > 0 ? `${selected.availableStock} available` : "Out of stock"}
        </Badge>
      </div>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium text-[#1B2420]">Select variant</legend>
        <div className="flex flex-wrap gap-2">
          {variants.map((v) => (
            <button
              key={v.id}
              type="button"
              onClick={() => setSelectedVariantId(v.id)}
              aria-pressed={selected.id === v.id}
              className={`min-h-11 rounded-lg border px-3.5 text-sm font-medium ${
                selected.id === v.id
                  ? "border-[#163A32] bg-[#163A32] text-white"
                  : "border-[#D4CBB9] bg-white text-[#1B2420] hover:bg-[#F2ECE1]"
              }`}
            >
              {v.title}
            </button>
          ))}
        </div>
      </fieldset>

      <div className="flex flex-wrap items-center gap-3">
        <label htmlFor="product-qty" className="text-sm font-medium text-[#1B2420]">
          Qty
        </label>
        <input
          id="product-qty"
          type="number"
          min={1}
          max={Math.max(1, selected.availableStock)}
          value={quantity}
          onChange={(e) => setQuantity(Math.max(1, Number(e.target.value) || 1))}
          className="min-h-11 w-20 rounded-lg border border-[#D4CBB9] bg-white px-3 text-sm"
        />
        <Button
          onClick={handleAddToCart}
          disabled={selected.availableStock <= 0}
          className="flex-1"
        >
          <ShoppingCart className="h-4 w-4" aria-hidden="true" />
          <span>Add to Cart</span>
        </Button>
        <Button variant="secondary" onClick={handleToggleWishlist} aria-label="Save to wishlist">
          <Heart className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>

      {feedback ? (
        <p role="status" className="text-xs font-medium text-[#165937]">
          {feedback}
        </p>
      ) : null}
      {errorMsg ? (
        <p role="alert" className="text-xs font-medium text-[#911E1E]">
          {errorMsg}
        </p>
      ) : null}
      <p className="text-xs text-[#526059]">SKU: {selected.sku} • Demo — no real payments</p>
    </Card>
  );
}
