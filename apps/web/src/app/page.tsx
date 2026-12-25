import { ArrowRight, CheckCircle2, Lock, ShieldCheck, Store } from "lucide-react";
import Link from "next/link";
import { Badge, Card } from "@/components/ui";

export default function HomePage() {
  return (
    <div className="mx-auto max-w-7xl space-y-12 px-4 py-10 sm:px-6 lg:py-14">
      <section className="grid gap-8 rounded-2xl border border-[#E3DACB] bg-white p-6 sm:p-10 lg:grid-cols-12 lg:items-center">
        <div className="space-y-5 lg:col-span-7">
          <Badge tone="brand">Independent Indian Storefronts</Badge>
          <h1 className="text-3xl font-semibold tracking-tight text-[#163A32] sm:text-4xl lg:text-5xl">
            Curated craft storefronts with strict tenant isolation &amp; transparent checkout.
          </h1>
          <p className="max-w-2xl text-base leading-relaxed text-[#47544D]">
            MarketNest brings independent workshops, studio ceramics, handloom textiles, and brassware
            into one unified marketplace account—backed by transactional inventory locks,
            shop-scoped staff capabilities, and sandbox-only payment verification.
          </p>
          <div className="flex flex-wrap gap-3 pt-1">
            <Link
              href="/marketplace"
              className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-[#163A32] px-5 text-sm font-medium text-white hover:bg-[#0F2A24]"
            >
              <span>Explore Marketplace</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
            <Link
              href="/seller"
              className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-[#D4CBB9] bg-[#FAF7F2] px-5 text-sm font-medium text-[#1B2420] hover:bg-[#F2ECE1]"
            >
              <Store className="h-4 w-4 text-[#C2562D]" aria-hidden="true" />
              <span>Seller Studio</span>
            </Link>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:col-span-5 lg:grid-cols-1">
          <Card className="bg-[#FAF7F2] p-4">
            <div className="flex items-start gap-3">
              <Lock className="mt-0.5 h-5 w-5 shrink-0 text-[#163A32]" aria-hidden="true" />
              <div>
                <h2 className="text-sm font-semibold text-[#1B2420]">
                  Server-Enforced Shop RBAC &amp; MFA
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-[#526059]">
                  16 explicit capabilities, delegation guards, and TOTP MFA for owners and platform
                  administrators.
                </p>
              </div>
            </div>
          </Card>

          <Card className="bg-[#FAF7F2] p-4">
            <div className="flex items-start gap-3">
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-[#1B6B43]" aria-hidden="true" />
              <div>
                <h2 className="text-sm font-semibold text-[#1B2420]">
                  Transactional Stock &amp; Minor-Unit Math
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-[#526059]">
                  Row-locked inventory reservations, immutable movement logs, and exact integer paise
                  allocations.
                </p>
              </div>
            </div>
          </Card>

          <Card className="bg-[#FAEAE3]/60 p-4">
            <div className="flex items-start gap-3">
              <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-[#C2562D]" aria-hidden="true" />
              <div>
                <h2 className="text-sm font-semibold text-[#1B2420]">Demo — No Real Payments</h2>
                <p className="mt-1 text-xs leading-relaxed text-[#526059]">
                  Deterministic simulator &amp; Razorpay test-mode adapters only; live keys are
                  rejected at API startup.
                </p>
              </div>
            </div>
          </Card>
        </div>
      </section>
    </div>
  );
}
