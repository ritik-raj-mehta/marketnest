import { Card, Badge } from "@/components/ui";

export default function CartPage() {
  return (
    <div className="mx-auto max-w-4xl space-y-4 px-4 py-10 sm:px-6">
      <Badge tone="accent">Demo — no real payments</Badge>
      <h1 className="text-2xl font-semibold text-[#163A32]">Shopping Cart</h1>
      <Card className="p-6 text-sm text-[#526059]">
        Persistent cart, transactional stock reservations, and sandbox checkout are scheduled for
        Phases 7–10.
      </Card>
    </div>
  );
}
