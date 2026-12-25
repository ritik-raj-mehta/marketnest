import { formatInrMinor } from "@marketnest/contracts";
import type { Metadata } from "next";
import Link from "next/link";
import { Badge, Card } from "@/components/ui";
import { fetchPublicApi } from "@/lib/server-api";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Marketplace Catalogue — MarketNest",
  description: "Search and browse independent Indian craft storefronts on MarketNest.",
};

interface PublicCategory {
  id: string;
  slug: string;
  name: string;
}

interface PublicProductItem {
  id: string;
  slug: string;
  title: string;
  description: string;
  minPriceMinor: number;
  inStock: boolean;
  shop: { id: string; slug: string; name: string };
  category: { id: string; slug: string; name: string };
  media: Array<{ url: string; altText: string }>;
}

export default async function MarketplacePage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; category?: string; sort?: string; page?: string }>;
}) {
  const sp = await searchParams;
  const q = sp.q?.trim() ?? "";
  const category = sp.category?.trim() ?? "";
  const sort = sp.sort?.trim() || "newest";
  const page = Number(sp.page || "1") || 1;

  const qs = new URLSearchParams();
  if (q) qs.set("q", q);
  if (category) qs.set("category", category);
  if (sort) qs.set("sort", sort);
  qs.set("page", String(page));
  qs.set("limit", "18");

  const [catData, prodData] = await Promise.all([
    fetchPublicApi<{ categories: PublicCategory[] }>("/api/v1/public/categories"),
    fetchPublicApi<{ products: PublicProductItem[]; total: number }>(
      `/api/v1/public/products?${qs.toString()}`,
    ),
  ]);

  const categories = catData?.categories ?? [];
  const products = prodData?.products ?? [];
  const apiReachable = prodData !== null;

  return (
    <div className="mx-auto max-w-7xl space-y-8 px-4 py-8 sm:px-6">
      <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
        <div>
          <Badge tone="brand">Marketplace Catalogue</Badge>
          <h1 className="mt-1 text-2xl font-semibold text-[#163A32] sm:text-3xl">
            Independent Craft &amp; Studio Goods
          </h1>
        </div>

        <form action="/marketplace" method="get" className="flex flex-wrap gap-2">
          {category ? <input type="hidden" name="category" value={category} /> : null}
          <label htmlFor="catalog-search" className="sr-only">
            Search products or storefronts
          </label>
          <input
            id="catalog-search"
            name="q"
            defaultValue={q}
            placeholder="Search pottery, handloom, brass..."
            className="min-h-11 w-full rounded-lg border border-[#D4CBB9] bg-white px-3.5 text-sm sm:w-64"
          />
          <label htmlFor="catalog-sort" className="sr-only">
            Sort products
          </label>
          <select
            id="catalog-sort"
            name="sort"
            defaultValue={sort}
            className="min-h-11 rounded-lg border border-[#D4CBB9] bg-white px-3 text-sm"
          >
            <option value="newest">Newest</option>
            <option value="relevance">Relevance</option>
            <option value="price_asc">Price: Low to High</option>
            <option value="price_desc">Price: High to Low</option>
          </select>
          <button
            type="submit"
            className="inline-flex min-h-11 items-center rounded-lg bg-[#163A32] px-4 text-sm font-medium text-white hover:bg-[#0F2A24]"
          >
            Search
          </button>
        </form>
      </div>

      <nav aria-label="Category filters" className="flex flex-wrap gap-2">
        <Link
          href={q ? `/marketplace?q=${encodeURIComponent(q)}` : "/marketplace"}
          className={`inline-flex min-h-10 items-center rounded-full border px-3.5 text-xs font-medium ${
            !category
              ? "border-[#163A32] bg-[#163A32] text-white"
              : "border-[#D4CBB9] bg-white text-[#1B2420] hover:bg-[#F2ECE1]"
          }`}
        >
          All categories
        </Link>
        {categories.map((cat) => (
          <Link
            key={cat.id}
            href={`/marketplace?category=${encodeURIComponent(cat.slug)}${q ? `&q=${encodeURIComponent(q)}` : ""}`}
            className={`inline-flex min-h-10 items-center rounded-full border px-3.5 text-xs font-medium ${
              category === cat.slug
                ? "border-[#163A32] bg-[#163A32] text-white"
                : "border-[#D4CBB9] bg-white text-[#1B2420] hover:bg-[#F2ECE1]"
            }`}
          >
            {cat.name}
          </Link>
        ))}
      </nav>

      {!apiReachable ? (
        <Card className="p-6 text-sm text-[#526059]">
          The demo API service is waking up or unavailable right now. Refresh in a moment to load
          live storefront listings.
        </Card>
      ) : products.length === 0 ? (
        <Card className="p-8 text-center text-sm text-[#526059]">
          No published listings matched your filters. Try clearing your search query or explore a
          different category.
        </Card>
      ) : (
        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {products.map((product) => (
            <Card key={product.id} className="flex flex-col overflow-hidden">
              <Link href={`/products/${product.id}`} className="block bg-[#F2ECE1]">
                <img
                  src={product.media[0]?.url || "/seed-media/ceramic-vessel.png"}
                  alt={product.media[0]?.altText || product.title}
                  className="h-52 w-full object-cover"
                />
              </Link>
              <div className="flex flex-1 flex-col justify-between space-y-3 p-4">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <Link
                      href={`/stores/${product.shop.slug}`}
                      className="text-xs font-medium text-[#C2562D] hover:underline"
                    >
                      {product.shop.name}
                    </Link>
                    <Badge tone={product.inStock ? "success" : "warning"}>
                      {product.inStock ? "In stock" : "Out of stock"}
                    </Badge>
                  </div>
                  <Link href={`/products/${product.id}`} className="block">
                    <h2 className="text-base font-semibold text-[#1B2420] hover:text-[#163A32]">
                      {product.title}
                    </h2>
                  </Link>
                  <p className="line-clamp-2 text-xs text-[#526059]">{product.description}</p>
                </div>
                <div className="flex items-center justify-between border-t border-[#E3DACB] pt-3">
                  <span className="text-base font-bold text-[#163A32]">
                    {formatInrMinor(product.minPriceMinor)}
                  </span>
                  <Link
                    href={`/products/${product.id}`}
                    className="inline-flex min-h-10 items-center rounded-lg border border-[#D4CBB9] px-3 text-xs font-medium text-[#1B2420] hover:bg-[#F2ECE1]"
                  >
                    View item
                  </Link>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
