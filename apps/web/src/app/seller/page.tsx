"use client";

import { formatInrMinor } from "@marketnest/contracts";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Badge, Button, Card, FormField } from "@/components/ui";
import { useIdentity } from "@/features/auth/use-session";
import { apiRequest } from "@/lib/api-client";

interface SellerApplicationItem {
  id: string;
  proposedName: string;
  proposedSlug: string;
  businessSummary: string;
  status: string;
  reviewNotes: string | null;
  shop: { id: string; slug: string; name: string; status: string } | null;
}

interface PlanItem {
  id: string;
  code: string;
  name: string;
  description: string;
  monthlyPriceMinor: number;
  maxActiveProducts: number;
  maxStaffSeats: number;
  commissionBps: number;
}

interface SubscriptionStatusResponse {
  shop: { id: string; slug: string; name: string; status: string };
  subscription: {
    id: string;
    status: string;
    providerMode: string;
    currentPeriodEnd: string;
    plan: PlanItem;
  } | null;
  paymentsMode: string;
  notice: string;
}

export default function SellerStudioPage() {
  const { identity, isLoading, refetch } = useIdentity();
  const [selectedShopId, setSelectedShopId] = useState("");
  const [proposedName, setProposedName] = useState("");
  const [proposedSlug, setProposedSlug] = useState("");
  const [businessSummary, setBusinessSummary] = useState("");
  const [brandName, setBrandName] = useState("");
  const [brandDescription, setBrandDescription] = useState("");
  const [brandEmail, setBrandEmail] = useState("");
  const [brandBannerUrl, setBrandBannerUrl] = useState("/seed-media/store-banner-craft.png");
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!selectedShopId && identity?.memberships.length) {
      setSelectedShopId(identity.memberships[0]!.shop.id);
    }
  }, [identity, selectedShopId]);

  const applicationsQuery = useQuery({
    queryKey: ["seller-applications", "mine"],
    enabled: Boolean(identity),
    queryFn: () =>
      apiRequest<{ applications: SellerApplicationItem[] }>("/api/v1/seller-applications/mine"),
  });

  const plansQuery = useQuery({
    queryKey: ["public", "plans"],
    queryFn: () => apiRequest<{ plans: PlanItem[] }>("/api/v1/public/plans"),
  });

  const subQuery = useQuery({
    queryKey: ["shop", selectedShopId, "subscription"],
    enabled: Boolean(selectedShopId),
    queryFn: () =>
      apiRequest<SubscriptionStatusResponse>(`/api/v1/shops/${selectedShopId}/subscription`),
  });

  if (isLoading) {
    return (
      <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
        <p className="text-sm text-[#526059]">Loading Seller Studio...</p>
      </div>
    );
  }

  if (!identity) {
    return (
      <div className="mx-auto max-w-md space-y-4 px-4 py-10 sm:px-6">
        <h1 className="text-2xl font-semibold text-[#163A32]">Seller Studio</h1>
        <Card className="space-y-4 p-6">
          <p className="text-sm text-[#526059]">
            Sign in to apply for a demo storefront, configure staff roles, and manage subscriptions.
          </p>
          <Link
            href="/auth/login"
            className="inline-flex min-h-11 items-center rounded-lg bg-[#163A32] px-4 text-sm font-medium text-white"
          >
            Sign in to continue
          </Link>
        </Card>
      </div>
    );
  }

  const activeMembership =
    identity.memberships.find((m) => m.shop.id === selectedShopId) ?? identity.memberships[0];
  const activePerms = new Set(activeMembership?.permissions ?? []);

  async function handleSaveBranding(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedShopId) return;
    setFeedback(null);
    setErrorMsg(null);
    try {
      await apiRequest(`/api/v1/shops/${selectedShopId}/settings`, {
        method: "PATCH",
        body: JSON.stringify({
          ...(brandName.trim() ? { name: brandName.trim() } : {}),
          ...(brandDescription.trim() ? { description: brandDescription.trim() } : {}),
          ...(brandEmail.trim() ? { supportEmail: brandEmail.trim() } : {}),
          ...(brandBannerUrl.trim() ? { bannerUrl: brandBannerUrl.trim() } : {}),
        }),
      });
      setFeedback("Storefront branding settings saved cleanly.");
      await Promise.all([subQuery.refetch(), refetch()]);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to save storefront settings");
    }
  }

  async function handleSubmitApplication(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    setErrorMsg(null);
    try {
      await apiRequest("/api/v1/seller-applications", {
        method: "POST",
        body: JSON.stringify({ proposedName, proposedSlug, businessSummary }),
      });
      setProposedName("");
      setProposedSlug("");
      setBusinessSummary("");
      setFeedback("Storefront application submitted for platform moderation review.");
      await applicationsQuery.refetch();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Application submission failed");
    }
  }

  async function handleSubscribe(planCode: string, outcome: "SUCCEED" | "FAIL") {
    setFeedback(null);
    setErrorMsg(null);
    try {
      await apiRequest(`/api/v1/shops/${selectedShopId}/subscription/checkout`, {
        method: "POST",
        body: JSON.stringify({
          planCode,
          idempotencyKey: `ui-sub-${selectedShopId}-${planCode}-${Date.now()}`,
          simulatorOutcome: outcome,
        }),
      });
      setFeedback(
        outcome === "SUCCEED"
          ? "Demo subscription activated! Storefront selling entitlements are now active."
          : "Simulated failure handled.",
      );
      await subQuery.refetch();
      await refetch();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Subscription checkout failed";
      if (outcome === "FAIL" && msg.includes("402")) {
        setErrorMsg("Simulated subscription payment declined cleanly. Storefront remains unactivated until payment succeeds.");
        await subQuery.refetch();
        return;
      }
      setErrorMsg(msg);
    }
  }

  return (
    <div className="mx-auto max-w-6xl space-y-8 px-4 py-10 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <Badge tone="accent">Demo — no real payments or real KYC</Badge>
          <h1 className="mt-1 text-2xl font-semibold text-[#163A32]">Seller Studio</h1>
        </div>
        {activeMembership ? (
          <div className="flex flex-wrap gap-2">
            {activePerms.has("products.read") ? (
              <Link
                href="/seller/catalog"
                className="inline-flex min-h-11 items-center rounded-lg bg-[#163A32] px-4 text-sm font-medium text-white hover:bg-[#0F2A24]"
              >
                Catalogue &amp; Stock
              </Link>
            ) : null}
            {activePerms.has("orders.read") ? (
              <Link
                href="/seller/orders"
                className="inline-flex min-h-11 items-center rounded-lg border border-[#D4CBB9] bg-white px-4 text-sm font-medium text-[#1B2420] hover:bg-[#F2ECE1]"
              >
                Orders &amp; Returns
              </Link>
            ) : null}
            {activePerms.has("staff.invite") || activePerms.has("staff.manage") ? (
              <Link
                href="/seller/team"
                className="inline-flex min-h-11 items-center rounded-lg border border-[#D4CBB9] bg-white px-4 text-sm font-medium text-[#1B2420] hover:bg-[#F2ECE1]"
              >
                Staff &amp; Roles
              </Link>
            ) : null}
            <Link
              href={`/stores/${activeMembership.shop.slug}`}
              className="inline-flex min-h-11 items-center rounded-lg border border-[#D4CBB9] bg-white px-4 text-sm font-medium text-[#163A32] hover:bg-[#F2ECE1]"
            >
              View Storefront
            </Link>
          </div>
        ) : null}
      </div>

      {!identity.user.twoFactorEnabled ? (
        <div
          role="status"
          className="rounded-lg border border-[#F1D59B] bg-[#FDF3DF] px-4 py-3 text-sm text-[#7D4B00]"
        >
          Shop owner billing, settings, and staff governance require TOTP MFA.{" "}
          <Link href="/account" className="font-semibold underline">
            Enable MFA on your Account page
          </Link>
          .
        </div>
      ) : null}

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

      {identity.memberships.length > 0 ? (
        <Card className="space-y-6 p-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-lg font-semibold text-[#1B2420]">
                Storefront Subscription &amp; Entitlements
              </h2>
              <p className="text-xs text-[#526059]">
                Simulated sandbox billing only — no real cards or seller fees are charged.
              </p>
            </div>
            <select
              aria-label="Select storefront"
              value={selectedShopId}
              onChange={(e) => setSelectedShopId(e.target.value)}
              className="min-h-11 rounded-lg border border-[#D4CBB9] bg-white px-3 text-sm"
            >
              {identity.memberships.map((m) => (
                <option key={m.shop.id} value={m.shop.id}>
                  {m.shop.name} ({m.shop.status})
                </option>
              ))}
            </select>
          </div>

          {subQuery.data?.subscription ? (
            <div className="rounded-lg border border-[#E3DACB] bg-[#FAF7F2] p-4 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-semibold text-[#163A32]">
                  Active Plan: {subQuery.data.subscription.plan.name} (
                  {subQuery.data.subscription.status})
                </p>
                <Badge tone="brand">
                  Up to {subQuery.data.subscription.plan.maxActiveProducts} products /{" "}
                  {subQuery.data.subscription.plan.maxStaffSeats} staff
                </Badge>
              </div>
              <p className="mt-1 text-xs text-[#526059]">
                Simulated platform commission:{" "}
                {(subQuery.data.subscription.plan.commissionBps / 100).toFixed(1)}% • Period ends{" "}
                {new Date(subQuery.data.subscription.currentPeriodEnd).toLocaleDateString()}
              </p>
            </div>
          ) : (
            <p className="text-sm text-[#8F5600]">
              No active subscription yet. Choose a plan below to activate selling.
            </p>
          )}

          <div className="grid gap-4 md:grid-cols-3">
            {(plansQuery.data?.plans ?? []).map((plan) => (
              <Card key={plan.code} className="flex flex-col justify-between space-y-4 p-4">
                <div className="space-y-1.5">
                  <h3 className="text-base font-semibold text-[#163A32]">{plan.name}</h3>
                  <p className="text-xl font-bold text-[#1B2420]">
                    {plan.monthlyPriceMinor === 0
                      ? "₹0 / mo"
                      : `${formatInrMinor(plan.monthlyPriceMinor)} / mo`}
                  </p>
                  <p className="text-xs text-[#526059]">{plan.description}</p>
                </div>
                <div className="space-y-2">
                  <Button
                    size="sm"
                    className="w-full"
                    onClick={() => handleSubscribe(plan.code, "SUCCEED")}
                  >
                    {plan.monthlyPriceMinor === 0
                      ? "Activate Free Plan"
                      : "Simulate Test Payment"}
                  </Button>
                  {plan.monthlyPriceMinor > 0 ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      className="w-full"
                      onClick={() => handleSubscribe(plan.code, "FAIL")}
                    >
                      Simulate Failed Payment
                    </Button>
                  ) : null}
                </div>
              </Card>
            ))}
          </div>
        </Card>
      ) : null}

      {activeMembership && activePerms.has("shop.settings.manage") ? (
        <Card className="space-y-4 p-6">
          <div>
            <h2 className="text-lg font-semibold text-[#1B2420]">Storefront Branding &amp; Settings</h2>
            <p className="text-xs text-[#526059]">
              Customize storefront name, story, support email, and banner for{" "}
              <code>/stores/{activeMembership.shop.slug}</code> (requires TOTP MFA).
            </p>
          </div>
          <form onSubmit={handleSaveBranding} className="grid gap-3 sm:grid-cols-2">
            <FormField
              id="brand-name"
              label="Storefront display name"
              value={brandName}
              onChange={(e) => setBrandName(e.target.value)}
              placeholder={activeMembership.shop.name}
            />
            <FormField
              id="brand-email"
              label="Public support email"
              type="email"
              value={brandEmail}
              onChange={(e) => setBrandEmail(e.target.value)}
              placeholder="studio@marketnest.demo"
            />
            <div className="sm:col-span-2">
              <FormField
                id="brand-desc"
                label="Storefront bio / tagline"
                value={brandDescription}
                onChange={(e) => setBrandDescription(e.target.value)}
                placeholder="Describe your craft studio and heritage techniques..."
              />
            </div>
            <FormField
              id="brand-banner"
              label="Banner image path"
              value={brandBannerUrl}
              onChange={(e) => setBrandBannerUrl(e.target.value)}
            />
            <div className="flex items-end">
              <Button type="submit" size="sm">
                Save Storefront Branding
              </Button>
            </div>
          </form>
        </Card>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="space-y-4 p-6">
          <h2 className="text-lg font-semibold text-[#1B2420]">Apply to Open a Storefront</h2>
          <p className="text-xs text-[#526059]">
            Synthetic portfolio onboarding only — do not submit real business documents or PAN/GST.
          </p>
          <form onSubmit={handleSubmitApplication} className="space-y-3">
            <FormField
              id="app-name"
              label="Storefront name"
              value={proposedName}
              onChange={(e) => setProposedName(e.target.value)}
              placeholder="Terracotta Craft House"
            />
            <FormField
              id="app-slug"
              label="Storefront URL slug"
              value={proposedSlug}
              onChange={(e) => setProposedSlug(e.target.value)}
              placeholder="terracotta-craft-house"
            />
            <div className="space-y-1.5">
              <label htmlFor="app-summary" className="block text-sm font-medium text-[#1B2420]">
                Studio &amp; catalogue summary
              </label>
              <textarea
                id="app-summary"
                rows={3}
                value={businessSummary}
                onChange={(e) => setBusinessSummary(e.target.value)}
                className="w-full rounded-lg border border-[#D4CBB9] bg-white px-3 py-2 text-sm text-[#1B2420]"
                placeholder="Describe the synthetic craft products you will showcase..."
              />
            </div>
            <Button type="submit">Submit application</Button>
          </form>
        </Card>

        <Card className="space-y-4 p-6">
          <h2 className="text-lg font-semibold text-[#1B2420]">Your Applications</h2>
          {(applicationsQuery.data?.applications ?? []).length === 0 ? (
            <p className="text-sm text-[#526059]">No applications submitted yet.</p>
          ) : (
            <div className="space-y-3">
              {(applicationsQuery.data?.applications ?? []).map((app) => (
                <div
                  key={app.id}
                  className="space-y-1 rounded-lg border border-[#E3DACB] p-3 text-sm"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-[#1B2420]">{app.proposedName}</span>
                    <Badge
                      tone={
                        app.status === "APPROVED"
                          ? "success"
                          : app.status === "REJECTED"
                            ? "danger"
                            : "warning"
                      }
                    >
                      {app.status}
                    </Badge>
                  </div>
                  <p className="text-xs text-[#526059]">/stores/{app.proposedSlug}</p>
                  {app.reviewNotes ? (
                    <p className="text-xs text-[#526059]">Note: {app.reviewNotes}</p>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
