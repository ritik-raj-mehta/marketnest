"use client";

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

export default function AdminDashboardPage() {
  const { identity, isLoading } = useIdentity();
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const canReviewShops =
    identity?.user.platformRole === "SUPER_ADMIN" || identity?.user.platformRole === "MODERATOR";

  const appsQuery = useQuery({
    queryKey: ["admin", "seller-applications"],
    enabled: Boolean(identity && canReviewShops && identity.user.twoFactorEnabled),
    queryFn: () =>
      apiRequest<{ applications: AdminApplicationItem[] }>("/api/v1/admin/seller-applications"),
  });

  if (isLoading) {
    return (
      <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
        <p className="text-sm text-[#526059]">Loading administration console...</p>
      </div>
    );
  }

  if (!identity || identity.user.platformRole === "USER") {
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
      await appsQuery.refetch();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to review application");
    }
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-10 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <Badge tone="accent">Platform Role: {identity.user.platformRole}</Badge>
          <h1 className="mt-1 text-2xl font-semibold text-[#163A32]">
            Platform Governance &amp; Review Queues
          </h1>
        </div>
      </div>

      {!identity.user.twoFactorEnabled ? (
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

      {canReviewShops ? (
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
                      <Button
                        size="sm"
                        variant="danger"
                        onClick={() => handleReview(app.id, "REJECT")}
                      >
                        Reject
                      </Button>
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </Card>
      ) : (
        <Card className="p-6 text-sm text-[#526059]">
          Support role active: shop approval queues are scoped to moderators and super admins.
        </Card>
      )}
    </div>
  );
}
