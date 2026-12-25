import { Card, Badge } from "@/components/ui";

export default function MarketplacePage() {
  return (
    <div className="mx-auto max-w-7xl space-y-4 px-4 py-10 sm:px-6">
      <Badge tone="brand">Catalogue &amp; Storefronts</Badge>
      <h1 className="text-2xl font-semibold text-[#163A32]">Marketplace Catalogue</h1>
      <Card className="p-6 text-sm text-[#526059]">
        Storefront listings, PostgreSQL full-text search, and category filters are scheduled for
        Phase 6.
      </Card>
    </div>
  );
}
