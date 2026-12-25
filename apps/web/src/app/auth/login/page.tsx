import { Card, Badge } from "@/components/ui";

export default function LoginPage() {
  return (
    <div className="mx-auto max-w-md space-y-4 px-4 py-10 sm:px-6">
      <Badge tone="brand">Database-Backed Sessions</Badge>
      <h1 className="text-2xl font-semibold text-[#163A32]">Sign in to MarketNest</h1>
      <Card className="p-6 text-sm text-[#526059]">
        Better Auth registration, cookie sessions, and TOTP MFA are scheduled for Phase 4.
      </Card>
    </div>
  );
}
