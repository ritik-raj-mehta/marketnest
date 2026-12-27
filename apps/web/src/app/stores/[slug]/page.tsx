import { formatInrMinor } from "@marketnest/contracts";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Badge, Card } from "@/components/ui";
import { fetchPublicApi } from "@/lib/server-api";

export const dynamic = "force-dynamic";

interface StorefrontResponse {
  store: {
    id: string;
    slug: string;
    name: string;
    description: string | null;
    logoUrl: string | null;
    bannerUrl: string | null;
  };
  products: Array<{
    id: string;
    slug: string;
    title: string;
    minPriceMinor: number;
    inStock: boolean;
    category: { name: string };
    media: Array<{ url: string; altText: string }>;
  }>;
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const data = await fetchPublicApi<StorefrontResponse>(`/api/v1/public/stores/${slug}`);
  if (!data) return { title: "Storefront — MarketNest" };
  return {
    title: `${data.store.name} — Storefront | MarketNest`,
    description: data.store.description || `Browse products from ${data.store.name} on MarketNest.`,
  };
}

export default async function StorefrontPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const data = await fetchPublicApi<StorefrontResponse>(`/api/v1/public/stores/${slug}`);
  if (!data) {
    notFound();
  }

  const { store, products } = data;
  const appOrigin = (process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000").replace(/\/$/, "");
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Store",
    name: store.name,
    description: store.description || `Browse products from ${store.name} on MarketNest.`,
    image: store.bannerUrl || store.logoUrl || "/seed-media/store-banner-craft.png",
    url: `${appOrigin}/stores/${store.slug}`,
  };

  return (
    <div className="mx-auto max-w-7xl space-y-8 px-4 py-8 sm:px-6">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      <Card className="overflow-hidden">
        <img
          src={store.bannerUrl || "/seed-media/store-banner-craft.png"}
          alt={`${store.name} storefront banner`}
          className="h-44 w-full object-cover sm:h-56"
        />
        <div className="space-y-2 p-6">
          <Badge tone="brand">Verified Demo Storefront</Badge>
          <h1 className="text-2xl font-semibold text-[#163A32] sm:text-3xl">{store.name}</h1>
          {store.description ? (
            <p className="max-w-3xl text-sm text-[#47544D]">{store.description}</p>
          ) : null}
        </div>
      </Card>

      {products.length === 0 ? (
        <Card className="p-6 text-sm text-[#526059]">
          This storefront has not published any listings yet.
        </Card>
      ) : (
        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {products.map((p) => (
            <Card key={p.id} className="overflow-hidden">
              <Link href={`/products/${p.id}`} className="block bg-[#F2ECE1]">
                <img
                  src={p.media[0]?.url || "/seed-media/ceramic-vessel.png"}
                  alt={p.media[0]?.altText || p.title}
                  className="h-48 w-full object-cover"
                />
              </Link>
              <div className="space-y-2 p-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs text-[#526059]">{p.category.name}</span>
                  <Badge tone={p.inStock ? "success" : "warning"}>
                    {p.inStock ? "In stock" : "Out of stock"}
                  </Badge>
                </div>
                <Link href={`/products/${p.id}`} className="block font-semibold text-[#1B2420]">
                  {p.title}
                </Link>
                <p className="text-sm font-bold text-[#163A32]">{formatInrMinor(p.minPriceMinor)}</p>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
