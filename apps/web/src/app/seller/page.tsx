import { Card, Badge } from "@/components/ui";

export default function SellerStudioPage() {
  return (
    <div className="mx-auto max-w-7xl space-y-4 px-4 py-10 sm:px-6">
      <Badge tone="brand">Seller Studio</Badge>
      <h1 className="text-2xl font-semibold text-[#163A32]">Seller Operations &amp; Storefronts</h1>
      <Card className="p-6 text-sm text-[#526059]">
        Seller onboarding, subscription plans, RBAC staff roles, and fulfilment tools are scheduled
        for Phases 4–9.
      </Card>
    </div>
  );
}
