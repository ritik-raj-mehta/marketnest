"use client";

import { formatInrMinor } from "@marketnest/contracts";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { Badge, Button, Card } from "@/components/ui";
import { useIdentity } from "@/features/auth/use-session";
import { apiRequest } from "@/lib/api-client";

interface AdminApplicationItem {
  id: string;
  proposedName: string;
  proposedSlug: string;
  businessSummary: string;
  status: string;
  applicantUser: { id: string; name: string; email: string; twoFactorEnabled: boolean };
}

interface AdminShopItem {
  id: string;
  slug: string;
  name: string;
  status: string;
  owner: { name: string; email: string };
  _count: { products: number; sellerOrders: number };
}

interface AdminListingItem {
  id: string;
  title: string;
  slug: string;
  status: string;
  moderationStatus: string;
  shop: { id: string; slug: string; name: string };
  category: { name: string };
}

interface AdminPlanItem {
  id: string;
  code: string;
  name: string;
  description: string;
  monthlyPriceMinor: number;
  maxActiveProducts: number;
  maxStaffSeats: number;
  commissionBps: number;
  isActive: boolean;
}

interface AdminDisputeItem {
  id: string;
  subject: string;
  description: string;
  status: string;
  resolutionNotes: string | null;
  user: { name: string; email: string };
  parentOrder: { id: string; orderNumber: string; paymentStatus: string; totalMinor: number };
}

interface DiagnosticsResponse {
  paymentAttempts: Array<{
    id: string;
    purpose: string;
    providerMode: string;
    providerOrderId: string | null;
    amountMinor: number;
    status: string;
    failureReason: string | null;
    createdAt: string;
  }>;
  providerEvents: Array<{
    id: string;
    provider: string;
    eventId: string;
    eventType: string;
    signatureValid: boolean;
    processingStatus: string;
    processingError: string | null;
  }>;
  jobs: Array<{
    id: string;
    type: string;
    status: string;
    attempts: number;
    maxAttempts: number;
    lastError: string | null;
  }>;
}

interface ReportsResponse {
  notice: string;
  metrics: {
    demoGmvMinor: number;
    paidOrdersCount: number;
    activeShopsCount: number;
    publishedListingsCount: number;
    openDisputesCount: number;
    simulatedCommissionMinor: number;
  };
}

interface AuditResponse {
  entries: Array<{
    id: string;
    action: string;
    targetType: string;
    targetId: string | null;
    createdAt: string;
    actorUser: { name: string; email: string; platformRole: string } | null;
  }>;
}

export default function AdminDashboardPage() {
  const { identity, isLoading } = useIdentity();
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [planCode, setPlanCode] = useState("");
  const [planName, setPlanName] = useState("");
  const [planDesc, setPlanDesc] = useState("");
  const [planPriceInr, setPlanPriceInr] = useState("1499");
  const [planMaxProducts, setPlanMaxProducts] = useState("100");
  const [planMaxSeats, setPlanMaxSeats] = useState("10");
  const [planCommissionBps, setPlanCommissionBps] = useState("500");
  const [auditActionFilter, setAuditActionFilter] = useState("");

  const role = identity?.user.platformRole ?? "USER";
  const mfaReady = Boolean(identity?.user.twoFactorEnabled);

  const canModerate = role === "SUPER_ADMIN" || role === "MODERATOR";
  const canSupport = role === "SUPER_ADMIN" || role === "SUPPORT";
  const isSuperAdmin = role === "SUPER_ADMIN";
  const isPlatformStaff = role !== "USER";

  const appsQuery = useQuery({
    queryKey: ["admin", "seller-applications"],
    enabled: Boolean(identity && canModerate && mfaReady),
    queryFn: () =>
      apiRequest<{ applications: AdminApplicationItem[] }>("/api/v1/admin/seller-applications"),
  });

  const shopsQuery = useQuery({
    queryKey: ["admin", "shops"],
    enabled: Boolean(identity && canModerate && mfaReady),
    queryFn: () => apiRequest<{ shops: AdminShopItem[] }>("/api/v1/admin/shops?limit=25"),
  });

  const listingsQuery = useQuery({
    queryKey: ["admin", "listings"],
    enabled: Boolean(identity && canModerate && mfaReady),
    queryFn: () => apiRequest<{ products: AdminListingItem[] }>("/api/v1/admin/listings?limit=25"),
  });

  const plansQuery = useQuery({
    queryKey: ["admin", "plans"],
    enabled: Boolean(identity && isSuperAdmin && mfaReady),
    queryFn: () => apiRequest<{ plans: AdminPlanItem[] }>("/api/v1/admin/plans"),
  });

  const reportsQuery = useQuery({
    queryKey: ["admin", "reports"],
    enabled: Boolean(identity && isSuperAdmin && mfaReady),
    queryFn: () => apiRequest<ReportsResponse>("/api/v1/admin/reports"),
  });

  const disputesQuery = useQuery({
    queryKey: ["admin", "disputes"],
    enabled: Boolean(identity && canSupport && mfaReady),
    queryFn: () => apiRequest<{ disputes: AdminDisputeItem[] }>("/api/v1/admin/disputes?limit=25"),
  });

  const diagnosticsQuery = useQuery({
    queryKey: ["admin", "diagnostics"],
    enabled: Boolean(identity && canSupport && mfaReady),
    queryFn: () => apiRequest<DiagnosticsResponse>("/api/v1/admin/diagnostics/payments"),
  });

  const auditQuery = useQuery({
    queryKey: ["admin", "audit", auditActionFilter],
    enabled: Boolean(identity && isPlatformStaff && mfaReady),
    queryFn: () => {
      const qs = auditActionFilter.trim()
        ? `&action=${encodeURIComponent(auditActionFilter.trim())}`
        : "";
      return apiRequest<AuditResponse>(`/api/v1/admin/audit?limit=25${qs}`);
    },
  });

  if (isLoading) {
    return (
      <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
        <p className="text-sm text-[#526059]">Loading administration console...</p>
      </div>
    );
  }

  if (!identity || role === "USER") {
    return (
      <div className="mx-auto max-w-xl space-y-4 px-4 py-10 sm:px-6">
        <h1 className="text-2xl font-semibold text-[#163A32]">Platform Administration</h1>
        <Card className="p-6 text-sm text-[#526059]">
          Restricted to platform moderators, support specialists, and super administrators.
        </Card>
      </div>
    );
  }

  async function handleReview(applicationId: string, decision: "APPROVE" | "REJECT") {
    setFeedback(null);
    setErrorMsg(null);
    try {
      await apiRequest(`/api/v1/admin/seller-applications/${applicationId}/review`, {
        method: "POST",
        body: JSON.stringify({
          decision,
          reviewNotes:
            decision === "APPROVE" ? "Approved for MarketNest portfolio demo." : "Application declined.",
        }),
      });
      setFeedback(`Application ${decision.toLowerCase()}d.`);
      await Promise.all([appsQuery.refetch(), shopsQuery.refetch(), auditQuery.refetch()]);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to review application");
    }
  }

  async function handleShopStatus(shopId: string, status: "ACTIVE" | "SUSPENDED") {
    setFeedback(null);
    setErrorMsg(null);
    try {
      await apiRequest(`/api/v1/admin/shops/${shopId}/status`, {
        method: "POST",
        body: JSON.stringify({
          status,
          reason:
            status === "SUSPENDED"
              ? "Suspended by moderation review pending compliance update."
              : "Re-activated following moderation verification.",
        }),
      });
      setFeedback(`Shop updated to ${status}.`);
      await Promise.all([shopsQuery.refetch(), auditQuery.refetch()]);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to update shop status");
    }
  }

  async function handleModerateListing(
    productId: string,
    moderationStatus: "APPROVED" | "FLAGGED" | "REMOVED",
  ) {
    setFeedback(null);
    setErrorMsg(null);
    try {
      await apiRequest(`/api/v1/admin/listings/${productId}/moderate`, {
        method: "POST",
        body: JSON.stringify({
          moderationStatus,
          notes: `Moderation action: ${moderationStatus}`,
        }),
      });
      setFeedback(`Listing marked ${moderationStatus}.`);
      await Promise.all([listingsQuery.refetch(), auditQuery.refetch()]);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to moderate listing");
    }
  }

  async function handleDisputeStatus(
    disputeId: string,
    status: "INVESTIGATING" | "RESOLVED" | "CLOSED",
  ) {
    setFeedback(null);
    setErrorMsg(null);
    try {
      await apiRequest(`/api/v1/admin/disputes/${disputeId}`, {
        method: "PATCH",
        body: JSON.stringify({
          status,
          resolutionNotes: `Support updated case to ${status} via console.`,
        }),
      });
      setFeedback(`Dispute moved to ${status} and customer notified.`);
      await Promise.all([disputesQuery.refetch(), auditQuery.refetch()]);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to update dispute");
    }
  }

  async function handleRequeueJob(jobId: string) {
    setFeedback(null);
    setErrorMsg(null);
    try {
      await apiRequest(`/api/v1/admin/diagnostics/jobs/${jobId}/requeue`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      setFeedback("Background job requeued and batch executed.");
      await Promise.all([diagnosticsQuery.refetch(), auditQuery.refetch()]);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to requeue job");
    }
  }

  async function handleReconcileAttempt(paymentAttemptId: string) {
    setFeedback(null);
    setErrorMsg(null);
    try {
      const res = await apiRequest<{ reconciled: boolean; status: string }>(
        `/api/v1/payments/attempts/${paymentAttemptId}/reconcile`,
        {
          method: "POST",
          body: JSON.stringify({}),
        },
      );
      setFeedback(
        res.reconciled
          ? `Payment attempt reconciled (${res.status}).`
          : `Reconciliation checked provider: current status ${res.status}.`,
      );
      await diagnosticsQuery.refetch();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Reconciliation check failed");
    }
  }

  async function handleUpsertPlan(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    setErrorMsg(null);
    try {
      await apiRequest("/api/v1/admin/plans", {
        method: "POST",
        body: JSON.stringify({
          code: planCode.trim(),
          name: planName.trim(),
          description: planDesc.trim(),
          monthlyPriceMinor: Math.round(Number(planPriceInr) * 100),
          maxActiveProducts: Number(planMaxProducts),
          maxStaffSeats: Number(planMaxSeats),
          commissionBps: Number(planCommissionBps),
          isActive: true,
        }),
      });
      setPlanCode("");
      setPlanName("");
      setPlanDesc("");
      setFeedback("Seller subscription plan saved and audited.");
      await Promise.all([plansQuery.refetch(), auditQuery.refetch()]);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to save plan");
    }
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-10 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <Badge tone="accent">Platform Role: {role}</Badge>
          <h1 className="mt-1 text-2xl font-semibold text-[#163A32]">
            Platform Governance, Moderation &amp; Diagnostics
          </h1>
          <p className="text-xs text-[#526059]">
            Least-privilege workspace: sections below match your assigned tier capabilities.
          </p>
        </div>
      </div>

      {!mfaReady ? (
        <div
          role="alert"
          className="rounded-lg border border-[#F1D59B] bg-[#FDF3DF] px-4 py-3 text-sm text-[#7D4B00]"
        >
          Platform admin capabilities require TOTP MFA.{" "}
          <Link href="/account" className="font-semibold underline">
            Enable MFA on Account page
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

      {isSuperAdmin && reportsQuery.data ? (
        <Card className="space-y-3 p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-semibold text-[#1B2420]">Platform Reports (Super Admin)</h2>
            <div className="flex items-center gap-2">
              <Badge tone="neutral">{reportsQuery.data.notice}</Badge>
              <a
                href="/api/v1/admin/reports.csv"
                className="inline-flex min-h-9 items-center rounded-lg border border-[#D4CBB9] bg-white px-3 text-xs font-medium text-[#163A32] hover:bg-[#F2ECE1]"
              >
                Export CSV
              </a>
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <div className="rounded-lg border border-[#E3DACB] bg-[#FAF7F2] p-3">
              <p className="text-xs text-[#526059]">Demo GMV</p>
              <p className="text-base font-bold text-[#163A32]">
                {formatInrMinor(reportsQuery.data.metrics.demoGmvMinor)}
              </p>
            </div>
            <div className="rounded-lg border border-[#E3DACB] bg-[#FAF7F2] p-3">
              <p className="text-xs text-[#526059]">Paid Orders</p>
              <p className="text-base font-bold text-[#1B2420]">
                {reportsQuery.data.metrics.paidOrdersCount}
              </p>
            </div>
            <div className="rounded-lg border border-[#E3DACB] bg-[#FAF7F2] p-3">
              <p className="text-xs text-[#526059]">Active Shops</p>
              <p className="text-base font-bold text-[#1B2420]">
                {reportsQuery.data.metrics.activeShopsCount}
              </p>
            </div>
            <div className="rounded-lg border border-[#E3DACB] bg-[#FAF7F2] p-3">
              <p className="text-xs text-[#526059]">Live Listings</p>
              <p className="text-base font-bold text-[#1B2420]">
                {reportsQuery.data.metrics.publishedListingsCount}
              </p>
            </div>
            <div className="rounded-lg border border-[#E3DACB] bg-[#FAF7F2] p-3">
              <p className="text-xs text-[#526059]">Open Disputes</p>
              <p className="text-base font-bold text-[#C2562D]">
                {reportsQuery.data.metrics.openDisputesCount}
              </p>
            </div>
            <div className="rounded-lg border border-[#E3DACB] bg-[#FAF7F2] p-3">
              <p className="text-xs text-[#526059]">Sim. Commission</p>
              <p className="text-base font-bold text-[#163A32]">
                {formatInrMinor(reportsQuery.data.metrics.simulatedCommissionMinor)}
              </p>
            </div>
          </div>
        </Card>
      ) : null}

      {canModerate ? (
        <>
          <Card className="space-y-4 p-6">
            <h2 className="text-lg font-semibold text-[#1B2420]">Seller Application Review Queue</h2>
            {(appsQuery.data?.applications ?? []).length === 0 ? (
              <p className="text-sm text-[#526059]">No pending or historical seller applications.</p>
            ) : (
              <div className="space-y-3">
                {(appsQuery.data?.applications ?? []).map((app) => (
                  <div
                    key={app.id}
                    className="flex flex-col justify-between gap-4 rounded-lg border border-[#E3DACB] p-4 sm:flex-row sm:items-center"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-[#1B2420]">{app.proposedName}</span>
                        <Badge tone="neutral">{app.status}</Badge>
                      </div>
                      <p className="text-xs text-[#526059]">
                        Slug: {app.proposedSlug} • Applicant: {app.applicantUser.email}
                      </p>
                      <p className="text-sm text-[#47544D]">{app.businessSummary}</p>
                    </div>
                    {app.status === "SUBMITTED" || app.status === "UNDER_REVIEW" ? (
                      <div className="flex shrink-0 gap-2">
                        <Button size="sm" onClick={() => handleReview(app.id, "APPROVE")}>
                          Approve
                        </Button>
                        <Button size="sm" variant="danger" onClick={() => handleReview(app.id, "REJECT")}>
                          Reject
                        </Button>
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card className="space-y-4 p-6">
            <h2 className="text-lg font-semibold text-[#1B2420]">Storefront Moderation</h2>
            <div className="space-y-2">
              {(shopsQuery.data?.shops ?? []).map((s) => (
                <div
                  key={s.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#E3DACB] p-3 text-sm"
                >
                  <div>
                    <span className="font-semibold text-[#1B2420]">{s.name}</span>{" "}
                    <Badge tone={s.status === "ACTIVE" ? "success" : "danger"}>{s.status}</Badge>
                    <p className="text-xs text-[#526059]">
                      /{s.slug} • Owner: {s.owner.email} • {s._count.products} products •{" "}
                      {s._count.sellerOrders} orders
                    </p>
                  </div>
                  {s.status === "ACTIVE" ? (
                    <Button size="sm" variant="danger" onClick={() => handleShopStatus(s.id, "SUSPENDED")}>
                      Suspend Shop
                    </Button>
                  ) : (
                    <Button size="sm" variant="secondary" onClick={() => handleShopStatus(s.id, "ACTIVE")}>
                      Reactivate Shop
                    </Button>
                  )}
                </div>
              ))}
            </div>
          </Card>

          <Card className="space-y-4 p-6">
            <h2 className="text-lg font-semibold text-[#1B2420]">Listing Moderation Queue</h2>
            <div className="space-y-2">
              {(listingsQuery.data?.products ?? []).map((p) => (
                <div
                  key={p.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#E3DACB] p-3 text-sm"
                >
                  <div>
                    <span className="font-semibold text-[#1B2420]">{p.title}</span>{" "}
                    <Badge tone={p.moderationStatus === "APPROVED" ? "success" : "warning"}>
                      {p.moderationStatus}
                    </Badge>
                    <p className="text-xs text-[#526059]">
                      {p.shop.name} • {p.category.name} • Status: {p.status}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => handleModerateListing(p.id, "APPROVED")}
                    >
                      Approve
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => handleModerateListing(p.id, "FLAGGED")}
                    >
                      Flag
                    </Button>
                    <Button
                      size="sm"
                      variant="danger"
                      onClick={() => handleModerateListing(p.id, "REMOVED")}
                    >
                      Remove
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </Card>
        </>
      ) : null}

      {isSuperAdmin ? (
        <Card className="space-y-4 p-6">
          <h2 className="text-lg font-semibold text-[#1B2420]">Seller Subscription Plans</h2>
          <div className="grid gap-3 md:grid-cols-3">
            {(plansQuery.data?.plans ?? []).map((pl) => (
              <div key={pl.id} className="rounded-lg border border-[#E3DACB] p-4 text-sm">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[#163A32]">{pl.name}</span>
                  <Badge tone={pl.isActive ? "success" : "neutral"}>{pl.code}</Badge>
                </div>
                <p className="mt-1 text-base font-bold">{formatInrMinor(pl.monthlyPriceMinor)}/mo</p>
                <p className="mt-1 text-xs text-[#526059]">
                  Max products: {pl.maxActiveProducts} • Seats: {pl.maxStaffSeats} • Commission:{" "}
                  {(pl.commissionBps / 100).toFixed(2)}%
                </p>
              </div>
            ))}
          </div>

          <form onSubmit={handleUpsertPlan} className="grid gap-3 border-t border-[#E3DACB] pt-4 sm:grid-cols-4">
            <input
              aria-label="Plan code"
              required
              value={planCode}
              onChange={(e) => setPlanCode(e.target.value)}
              placeholder="code (e.g. craft-pro)"
              className="min-h-11 rounded-lg border border-[#D4CBB9] bg-white px-3 text-sm"
            />
            <input
              aria-label="Plan name"
              required
              value={planName}
              onChange={(e) => setPlanName(e.target.value)}
              placeholder="Display name"
              className="min-h-11 rounded-lg border border-[#D4CBB9] bg-white px-3 text-sm"
            />
            <input
              aria-label="Monthly price INR"
              type="number"
              required
              min={0}
              value={planPriceInr}
              onChange={(e) => setPlanPriceInr(e.target.value)}
              placeholder="Monthly INR"
              className="min-h-11 rounded-lg border border-[#D4CBB9] bg-white px-3 text-sm"
            />
            <input
              aria-label="Commission bps"
              type="number"
              required
              min={0}
              max={5000}
              value={planCommissionBps}
              onChange={(e) => setPlanCommissionBps(e.target.value)}
              placeholder="Fee bps (e.g. 500 = 5%)"
              className="min-h-11 rounded-lg border border-[#D4CBB9] bg-white px-3 text-sm"
            />
            <input
              aria-label="Plan description"
              required
              value={planDesc}
              onChange={(e) => setPlanDesc(e.target.value)}
              placeholder="Plan summary for sellers..."
              className="min-h-11 rounded-lg border border-[#D4CBB9] bg-white px-3 text-sm sm:col-span-2"
            />
            <input
              aria-label="Max products"
              type="number"
              required
              min={1}
              value={planMaxProducts}
              onChange={(e) => setPlanMaxProducts(e.target.value)}
              placeholder="Max products"
              className="min-h-11 rounded-lg border border-[#D4CBB9] bg-white px-3 text-sm"
            />
            <div className="flex gap-2">
              <input
                aria-label="Max seats"
                type="number"
                required
                min={1}
                value={planMaxSeats}
                onChange={(e) => setPlanMaxSeats(e.target.value)}
                placeholder="Max seats"
                className="min-h-11 w-24 rounded-lg border border-[#D4CBB9] bg-white px-3 text-sm"
              />
              <Button type="submit" size="sm">
                Save Plan
              </Button>
            </div>
          </form>
        </Card>
      ) : null}

      {canSupport ? (
        <>
          <Card className="space-y-4 p-6">
            <h2 className="text-lg font-semibold text-[#1B2420]">Support &amp; Disputes Desk</h2>
            {(disputesQuery.data?.disputes ?? []).length === 0 ? (
              <p className="text-sm text-[#526059]">No customer disputes reported yet.</p>
            ) : (
              <div className="space-y-3">
                {(disputesQuery.data?.disputes ?? []).map((d) => (
                  <div
                    key={d.id}
                    className="flex flex-col justify-between gap-3 rounded-lg border border-[#E3DACB] p-4 sm:flex-row sm:items-center"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-[#1B2420]">{d.subject}</span>
                        <Badge tone={d.status === "RESOLVED" ? "success" : "warning"}>{d.status}</Badge>
                      </div>
                      <p className="text-xs text-[#526059]">
                        Order {d.parentOrder.orderNumber} ({formatInrMinor(d.parentOrder.totalMinor)}) •{" "}
                        {d.user.email}
                      </p>
                      <p className="text-sm text-[#47544D]">{d.description}</p>
                    </div>
                    <div className="flex shrink-0 flex-wrap gap-2">
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => handleDisputeStatus(d.id, "INVESTIGATING")}
                      >
                        Investigate
                      </Button>
                      <Button size="sm" onClick={() => handleDisputeStatus(d.id, "RESOLVED")}>
                        Resolve
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card className="space-y-4 p-6">
            <h2 className="text-lg font-semibold text-[#1B2420]">
              Payment Reconciliation &amp; Job Queue Diagnostics
            </h2>
            <div className="grid gap-4 lg:grid-cols-2">
              <div className="space-y-2">
                <h3 className="text-sm font-semibold text-[#163A32]">Recent Payment Attempts</h3>
                {(diagnosticsQuery.data?.paymentAttempts ?? []).slice(0, 8).map((pa) => (
                  <div
                    key={pa.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded border border-[#E3DACB] p-2.5 text-xs"
                  >
                    <div>
                      <div className="font-medium">
                        {pa.purpose} • {pa.providerMode} — {formatInrMinor(pa.amountMinor)} ({pa.status})
                      </div>
                      {pa.failureReason ? (
                        <p className="mt-1 text-[#911E1E]">{pa.failureReason}</p>
                      ) : null}
                    </div>
                    {pa.providerOrderId && pa.status === "PENDING_PROVIDER" ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => handleReconcileAttempt(pa.id)}
                      >
                        Reconcile
                      </Button>
                    ) : null}
                  </div>
                ))}
              </div>
              <div className="space-y-2">
                <h3 className="text-sm font-semibold text-[#163A32]">PostgreSQL Jobs &amp; Dead Letters</h3>
                {(diagnosticsQuery.data?.jobs ?? []).slice(0, 8).map((j) => (
                  <div
                    key={j.id}
                    className="flex items-center justify-between gap-2 rounded border border-[#E3DACB] p-2.5 text-xs"
                  >
                    <div>
                      <p className="font-medium">
                        {j.type} • {j.status} ({j.attempts}/{j.maxAttempts})
                      </p>
                      {j.lastError ? <p className="text-[#911E1E]">{j.lastError}</p> : null}
                    </div>
                    {j.status === "DEAD_LETTER" || j.status === "FAILED_RETRY" ? (
                      <Button size="sm" variant="secondary" onClick={() => handleRequeueJob(j.id)}>
                        Requeue
                      </Button>
                    ) : null}
                  </div>
                ))}
              </div>
            </div>
            <div className="space-y-2 border-t border-[#E3DACB] pt-4">
              <h3 className="text-sm font-semibold text-[#163A32]">Webhook &amp; Provider Events</h3>
              {(diagnosticsQuery.data?.providerEvents ?? []).length === 0 ? (
                <p className="text-xs text-[#526059]">No provider webhook events recorded yet.</p>
              ) : (
                <div className="grid gap-2 sm:grid-cols-2">
                  {(diagnosticsQuery.data?.providerEvents ?? []).slice(0, 6).map((ev) => (
                    <div key={ev.id} className="rounded border border-[#E3DACB] p-2.5 text-xs">
                      <p className="font-medium">
                        {ev.provider} • {ev.eventType} ({ev.processingStatus})
                      </p>
                      <p className="text-[#526059]">
                        ID: {ev.eventId} • Signature: {ev.signatureValid ? "Valid" : "Invalid"}
                      </p>
                      {ev.processingError ? (
                        <p className="text-[#911E1E]">{ev.processingError}</p>
                      ) : null}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </Card>
        </>
      ) : null}

      <Card className="space-y-3 p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold text-[#1B2420]">Platform Audit Trail (Scoped)</h2>
          <input
            aria-label="Filter audit action"
            value={auditActionFilter}
            onChange={(e) => setAuditActionFilter(e.target.value)}
            placeholder="Filter action (e.g. admin.shop)"
            className="min-h-9 w-full rounded-lg border border-[#D4CBB9] bg-white px-3 text-xs sm:w-64"
          />
        </div>
        <div className="space-y-2 text-xs">
          {(auditQuery.data?.entries ?? []).slice(0, 15).map((e) => (
            <div
              key={e.id}
              className="flex flex-wrap justify-between gap-2 rounded border border-[#E3DACB] p-2.5"
            >
              <span>
                <strong>{e.action}</strong> on {e.targetType} ({e.targetId ?? "-"})
              </span>
              <span className="text-[#526059]">
                {e.actorUser?.email ?? "system"} • {new Date(e.createdAt).toLocaleString()}
              </span>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
