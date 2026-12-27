"use client";

import { formatInrMinor } from "@marketnest/contracts";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Badge, Button, Card, FormField } from "@/components/ui";
import { useIdentity } from "@/features/auth/use-session";
import { apiRequest } from "@/lib/api-client";

interface SellerProductItem {
  id: string;
  title: string;
  slug: string;
  status: string;
  moderationStatus: string;
  category: { name: string };
  variants: Array<{
    id: string;
    sku: string;
    title: string;
    priceMinor: number;
    stockOnHand: number;
    stockReserved: number;
  }>;
}

interface MovementItem {
  id: string;
  kind: string;
  quantityDelta: number;
  note: string | null;
  createdAt: string;
  variant: { sku: string; title: string; product: { title: string } };
}

export default function SellerCatalogPage() {
  const { identity, isLoading } = useIdentity();
  const [selectedShopId, setSelectedShopId] = useState("");
  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [description, setDescription] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [mediaUrl, setMediaUrl] = useState("/seed-media/ceramic-vessel.png");
  const [sku, setSku] = useState("");
  const [priceInr, setPriceInr] = useState("1499");
  const [stock, setStock] = useState("10");
  const [selectedProductIds, setSelectedProductIds] = useState<string[]>([]);
  const [bulkConfirmAction, setBulkConfirmAction] = useState<"PUBLISHED" | "ARCHIVED" | null>(
    null,
  );
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!selectedShopId && identity?.memberships.length) {
      setSelectedShopId(identity.memberships[0]!.shop.id);
    }
  }, [identity, selectedShopId]);

  const categoriesQuery = useQuery({
    queryKey: ["public", "categories"],
    queryFn: () =>
      apiRequest<{ categories: Array<{ id: string; slug: string; name: string }> }>(
        "/api/v1/public/categories",
      ),
  });

  const seedMediaQuery = useQuery({
    queryKey: ["public", "seed-media"],
    queryFn: () =>
      apiRequest<{ media: Array<{ url: string; label: string }> }>("/api/v1/public/seed-media"),
  });

  useEffect(() => {
    if (!categoryId && categoriesQuery.data?.categories.length) {
      setCategoryId(categoriesQuery.data.categories[0]!.id);
    }
  }, [categoriesQuery.data, categoryId]);

  const productsQuery = useQuery({
    queryKey: ["shop", selectedShopId, "products"],
    enabled: Boolean(selectedShopId),
    queryFn: () =>
      apiRequest<{ products: SellerProductItem[] }>(`/api/v1/shops/${selectedShopId}/products`),
  });

  const movementsQuery = useQuery({
    queryKey: ["shop", selectedShopId, "inventory-movements"],
    enabled: Boolean(selectedShopId),
    queryFn: () =>
      apiRequest<{ movements: MovementItem[] }>(
        `/api/v1/shops/${selectedShopId}/inventory/movements`,
      ),
  });

  if (isLoading) {
    return (
      <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
        <p className="text-sm text-[#526059]">Loading seller catalogue...</p>
      </div>
    );
  }

  if (!identity || identity.memberships.length === 0) {
    return (
      <div className="mx-auto max-w-xl space-y-4 px-4 py-10 sm:px-6">
        <h1 className="text-2xl font-semibold text-[#163A32]">Seller Catalogue</h1>
        <Card className="p-6 text-sm text-[#526059]">
          Sign in with an approved storefront membership to manage products and inventory.{" "}
          <Link href="/seller" className="font-medium text-[#163A32] underline">
            Go to Seller Studio
          </Link>
        </Card>
      </div>
    );
  }

  async function handleCreateProduct(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    setErrorMsg(null);
    try {
      const priceMinor = Math.round(Number(priceInr) * 100);
      await apiRequest(`/api/v1/shops/${selectedShopId}/products`, {
        method: "POST",
        body: JSON.stringify({
          title,
          slug,
          description,
          categoryId,
          status: "PUBLISHED",
          media: [{ url: mediaUrl, altText: title }],
          variants: [
            {
              sku,
              title: "Standard Edition",
              priceMinor,
              initialStock: Number(stock) || 0,
            },
          ],
        }),
      });
      setTitle("");
      setSlug("");
      setDescription("");
      setSku("");
      setFeedback("Product published to storefront catalogue.");
      await productsQuery.refetch();
      await movementsQuery.refetch();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Unable to create product");
    }
  }

  async function handleAdjustStock(variantId: string, delta: number) {
    setFeedback(null);
    setErrorMsg(null);
    try {
      await apiRequest(`/api/v1/shops/${selectedShopId}/inventory/variants/${variantId}/adjust`, {
        method: "POST",
        body: JSON.stringify({
          quantityDelta: delta,
          note: delta > 0 ? "Manual restock (+1)" : "Manual stock adjustment (-1)",
        }),
      });
      setFeedback("Stock movement recorded.");
      await productsQuery.refetch();
      await movementsQuery.refetch();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to adjust stock");
    }
  }

  function toggleProductSelected(id: string) {
    setSelectedProductIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
    setBulkConfirmAction(null);
  }

  async function executeBulkStatus(nextStatus: "PUBLISHED" | "ARCHIVED") {
    setFeedback(null);
    setErrorMsg(null);
    try {
      for (const productId of selectedProductIds) {
        if (nextStatus === "ARCHIVED") {
          await apiRequest(`/api/v1/shops/${selectedShopId}/products/${productId}/archive`, {
            method: "POST",
            body: JSON.stringify({}),
          });
        } else {
          await apiRequest(`/api/v1/shops/${selectedShopId}/products/${productId}`, {
            method: "PATCH",
            body: JSON.stringify({ status: "PUBLISHED" }),
          });
        }
      }
      setFeedback(`Updated ${selectedProductIds.length} product(s) to ${nextStatus}.`);
      setSelectedProductIds([]);
      setBulkConfirmAction(null);
      await productsQuery.refetch();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Bulk product update failed");
      setBulkConfirmAction(null);
    }
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-10 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <Badge tone="brand">Catalogue &amp; Inventory Ledger</Badge>
          <h1 className="mt-1 text-2xl font-semibold text-[#163A32]">Products &amp; Stock</h1>
        </div>
        <select
          aria-label="Select shop"
          value={selectedShopId}
          onChange={(e) => setSelectedShopId(e.target.value)}
          className="min-h-11 rounded-lg border border-[#D4CBB9] bg-white px-3 text-sm"
        >
          {identity.memberships.map((m) => (
            <option key={m.shop.id} value={m.shop.id}>
              {m.shop.name}
            </option>
          ))}
        </select>
      </div>

      {feedback ? (
        <div role="status" className="rounded-lg border border-[#BBE0CA] bg-[#E4F4EB] p-3 text-sm text-[#165937]">
          {feedback}
        </div>
      ) : null}
      {errorMsg ? (
        <div role="alert" className="rounded-lg border border-[#F2C0C0] bg-[#FCEAEA] p-3 text-sm text-[#911E1E]">
          {errorMsg}
        </div>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-12">
        <Card className="space-y-4 p-6 lg:col-span-5">
          <h2 className="text-lg font-semibold text-[#1B2420]">Add Product Listing</h2>
          <p className="text-xs text-[#526059]">
            Hosted zero-spend demo uses committed seed media assets (`seed_only`); arbitrary uploads
            to ephemeral Render storage are disabled.
          </p>
          <form onSubmit={handleCreateProduct} className="space-y-3">
            <FormField
              id="prod-title"
              label="Product title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Handwoven Cotton Throw"
            />
            <FormField
              id="prod-slug"
              label="Product slug"
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
              placeholder="handwoven-cotton-throw"
            />
            <div className="space-y-1">
              <label htmlFor="prod-cat" className="block text-sm font-medium text-[#1B2420]">
                Category
              </label>
              <select
                id="prod-cat"
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
                className="min-h-11 w-full rounded-lg border border-[#D4CBB9] bg-white px-3 text-sm"
              >
                {(categoriesQuery.data?.categories ?? []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label htmlFor="prod-media" className="block text-sm font-medium text-[#1B2420]">
                Seed Media Artwork
              </label>
              <select
                id="prod-media"
                value={mediaUrl}
                onChange={(e) => setMediaUrl(e.target.value)}
                className="min-h-11 w-full rounded-lg border border-[#D4CBB9] bg-white px-3 text-sm"
              >
                {(seedMediaQuery.data?.media ?? []).map((m) => (
                  <option key={m.url} value={m.url}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label htmlFor="prod-desc" className="block text-sm font-medium text-[#1B2420]">
                Description
              </label>
              <textarea
                id="prod-desc"
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="w-full rounded-lg border border-[#D4CBB9] bg-white px-3 py-2 text-sm"
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <FormField
                id="prod-sku"
                label="SKU"
                value={sku}
                onChange={(e) => setSku(e.target.value)}
                placeholder="KL-001"
              />
              <FormField
                id="prod-price"
                label="Price (INR)"
                type="number"
                value={priceInr}
                onChange={(e) => setPriceInr(e.target.value)}
              />
              <FormField
                id="prod-stock"
                label="Initial stock"
                type="number"
                value={stock}
                onChange={(e) => setStock(e.target.value)}
              />
            </div>
            <Button type="submit">Publish listing</Button>
          </form>
        </Card>

        <div className="space-y-6 lg:col-span-7">
          <Card className="space-y-4 p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-semibold text-[#1B2420]">Storefront Products</h2>
              {selectedProductIds.length > 0 ? (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-medium text-[#526059]">
                    {selectedProductIds.length} selected
                  </span>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => setBulkConfirmAction("PUBLISHED")}
                  >
                    Bulk Publish
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={() => setBulkConfirmAction("ARCHIVED")}
                  >
                    Bulk Archive
                  </Button>
                </div>
              ) : null}
            </div>
            {bulkConfirmAction ? (
              <div
                role="alertdialog"
                aria-label="Confirm bulk product update"
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#F1D59B] bg-[#FDF3DF] p-3 text-xs text-[#7D4B00]"
              >
                <span>
                  Confirm updating <strong>{selectedProductIds.length}</strong> selected listing(s) to{" "}
                  <strong>{bulkConfirmAction}</strong>?
                </span>
                <div className="flex gap-2">
                  <Button size="sm" onClick={() => executeBulkStatus(bulkConfirmAction)}>
                    Confirm {bulkConfirmAction}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setBulkConfirmAction(null)}>
                    Cancel
                  </Button>
                </div>
              </div>
            ) : null}
            <div className="space-y-3">
              {(productsQuery.data?.products ?? []).map((prod) => (
                <div key={prod.id} className="space-y-2 rounded-lg border border-[#E3DACB] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="flex items-center gap-2 font-semibold text-[#1B2420]">
                      <input
                        type="checkbox"
                        checked={selectedProductIds.includes(prod.id)}
                        onChange={() => toggleProductSelected(prod.id)}
                      />
                      <span>{prod.title}</span>
                    </label>
                    <Badge tone="brand">{prod.status}</Badge>
                  </div>
                  {prod.variants.map((v) => (
                    <div
                      key={v.id}
                      className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#526059]"
                    >
                      <span>
                        {v.sku} • {formatInrMinor(v.priceMinor)} • On hand: {v.stockOnHand} (Reserved:{" "}
                        {v.stockReserved})
                      </span>
                      <div className="flex gap-1.5">
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => handleAdjustStock(v.id, 1)}
                        >
                          +1
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => handleAdjustStock(v.id, -1)}
                        >
                          -1
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </Card>

          <Card className="space-y-3 p-6">
            <h2 className="text-lg font-semibold text-[#1B2420]">Immutable Inventory Ledger</h2>
            <div className="space-y-2">
              {(movementsQuery.data?.movements ?? []).slice(0, 8).map((m) => (
                <div key={m.id} className="text-xs text-[#526059]">
                  <span className="font-medium text-[#1B2420]">{m.kind}</span> ({m.quantityDelta >= 0 ? `+${m.quantityDelta}` : m.quantityDelta}) •{" "}
                  {m.variant.sku} — {m.note || "Recorded"}
                </div>
              ))}
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
