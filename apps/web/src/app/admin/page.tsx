import { Card, Badge } from "@/components/ui";

export default function AdminDashboardPage() {
  return (
    <div className="mx-auto max-w-7xl space-y-4 px-4 py-10 sm:px-6">
      <Badge tone="accent">Platform Administration</Badge>
      <h1 className="text-2xl font-semibold text-[#163A32]">Platform Governance &amp; Moderation</h1>
      <Card className="p-6 text-sm text-[#526059]">
        Tiered admin review queues, shop moderation, payment diagnostics, and audit inspection are
        scheduled for Phase 11.
      </Card>
    </div>
  );
}
