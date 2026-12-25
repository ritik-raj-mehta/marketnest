import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Badge, Card } from "@/components/ui";
import {
  ProductDetailClient,
  type ProductVariantView,
} from "@/features/catalog/product-detail-client";
import { fetchPublicApi } from "@/lib/server-api";

export const dynamic = "force-dynamic";

interface ProductDetailPayload {
  product: {
    id: string;
    slug: string;
    title: string;
    description: string;
    shop: { id: string; slug: string; name: string; description: string | null };
    category: { id: string; slug: string; name: string };
    media: Array<{ id: string; url: string; altText: string }>;
    variants: ProductVariantView[];
    reviews: Array<{
      id: string;
      rating: number;
      title: string;
      body: string;
      authorName: string;
      createdAt: string;
    }>;
  };
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const data = await fetchPublicApi<ProductDetailPayload>(`/api/v1/public/products/${id}`);
  if (!data) {
    return { title: "Product — MarketNest" };
  }
  return {
    title: `${data.product.title} — ${data.product.shop.name} | MarketNest`,
    description: data.product.description.slice(0, 155),
  };
}

export default async function ProductDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const data = await fetchPublicApi<ProductDetailPayload>(`/api/v1/public/products/${id}`);
  if (!data) {
    notFound();
  }

  const { product } = data;
  const firstVariant = product.variants[0];
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: product.title,
    description: product.description,
    sku: firstVariant?.sku,
    offers: firstVariant
      ? {
          "@type": "Offer",
          priceCurrency: "INR",
          price: (firstVariant.priceMinor / 100).toFixed(2),
          availability:
            firstVariant.availableStock > 0
              ? "https://schema.org/InStock"
              : "https://schema.org/OutOfStock",
        }
      : undefined,
  };

  return (
    <div className="mx-auto max-w-6xl space-y-10 px-4 py-8 sm:px-6">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />

      <nav aria-label="Breadcrumb" className="text-xs text-[#526059]">
        <Link href="/marketplace" className="hover:underline">
          Marketplace
        </Link>{" "}
        /{" "}
        <Link href={`/stores/${product.shop.slug}`} className="hover:underline">
          {product.shop.name}
        </Link>{" "}
        / <span className="text-[#1B2420]">{product.title}</span>
      </nav>

      <div className="grid gap-8 lg:grid-cols-12">
        <div className="lg:col-span-6">
          <Card className="overflow-hidden bg-[#F2ECE1]">
            <img
              src={product.media[0]?.url || "/seed-media/ceramic-vessel.png"}
              alt={product.media[0]?.altText || product.title}
              className="h-80 w-full object-cover sm:h-96"
            />
          </Card>
        </div>

        <div className="space-y-5 lg:col-span-6">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="brand">{product.category.name}</Badge>
              <Link
                href={`/stores/${product.shop.slug}`}
                className="text-xs font-medium text-[#C2562D] hover:underline"
              >
                Sold by {product.shop.name}
              </Link>
            </div>
            <h1 className="text-2xl font-semibold text-[#163A32] sm:text-3xl">{product.title}</h1>
            <p className="text-sm leading-relaxed text-[#47544D]">{product.description}</p>
          </div>

          <ProductDetailClient productId={product.id} variants={product.variants} />
        </div>
      </div>

      <section className="space-y-4 border-t border-[#E3DACB] pt-8">
        <h2 className="text-lg font-semibold text-[#1B2420]">Verified Purchase Reviews</h2>
        {product.reviews.length === 0 ? (
          <p className="text-sm text-[#526059]">No verified buyer reviews yet.</p>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {product.reviews.map((rev) => (
              <Card key={rev.id} className="space-y-1.5 p-4">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-[#1B2420]">{rev.title}</span>
                  <Badge tone="brand">{rev.rating} / 5</Badge>
                </div>
                <p className="text-xs text-[#526059]">By {rev.authorName}</p>
                <p className="text-sm text-[#47544D]">{rev.body}</p>
              </Card>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
