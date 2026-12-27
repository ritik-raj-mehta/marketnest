"use client";

import { formatInrMinor } from "@marketnest/contracts";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Badge, Button, Card } from "@/components/ui";
import { useIdentity } from "@/features/auth/use-session";
import { apiRequest } from "@/lib/api-client";

interface SellerOrderItem {
  id: string;
  sellerOrderNumber: string;
  totalMinor: number;
  fulfilmentStatus: string;
  refundStatus: string;
  settlementStatus: string;
  lines: Array<{ id: string; productTitleSnapshot: string; quantity: number }>;
  shipment: { trackingCode: string; status: string } | null;
}

interface ReturnItem {
  id: string;
  status: string;
  quantity: number;
  reason: string;
  sellerOrder: { sellerOrderNumber: string };
  orderLine: { productTitleSnapshot: string };
}

interface SettlementsPayload {
  notice: string;
  summary: {
    accruedMinor: number;
    settledSimulatedMinor: number;
    commissionNetMinor: number;
  };
}

export default function SellerOrdersPage() {
  const { identity, isLoading } = useIdentity();
  const [selectedShopId, setSelectedShopId] = useState("");
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const activeMembership =
    identity?.memberships.find((m) => m.shop.id === selectedShopId) ?? identity?.memberships[0];
  const canApproveRefunds = activeMembership?.permissions.includes("refunds.approve") ?? false;

  useEffect(() => {
    if (!selectedShopId && identity?.memberships.length) {
      setSelectedShopId(identity.memberships[0]!.shop.id);
    }
  }, [identity, selectedShopId]);

  const ordersQuery = useQuery({
    queryKey: ["shop", selectedShopId, "orders"],
    enabled: Boolean(selectedShopId),
    queryFn: () =>
      apiRequest<{ orders: SellerOrderItem[] }>(`/api/v1/shops/${selectedShopId}/orders`),
  });

  const returnsQuery = useQuery({
    queryKey: ["shop", selectedShopId, "returns"],
    enabled: Boolean(selectedShopId),
    queryFn: () =>
      apiRequest<{ returns: ReturnItem[] }>(`/api/v1/shops/${selectedShopId}/returns`),
  });

  const settlementsQuery = useQuery({
    queryKey: ["shop", selectedShopId, "settlements"],
    enabled: Boolean(selectedShopId),
    queryFn: () =>
      apiRequest<SettlementsPayload>(`/api/v1/shops/${selectedShopId}/reports/settlements`),
  });

  if (isLoading) {
    return (
      <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
        <p className="text-sm text-[#526059]">Loading seller orders...</p>
      </div>
    );
  }

  if (!identity || identity.memberships.length === 0) {
    return (
      <div className="mx-auto max-w-xl space-y-4 px-4 py-10 sm:px-6">
        <h1 className="text-2xl font-semibold text-[#163A32]">Seller Fulfilment &amp; Returns</h1>
        <Card className="p-6 text-sm text-[#526059]">
          Sign in with a storefront membership to view orders.{" "}
          <Link href="/seller" className="font-medium text-[#163A32] underline">
            Go to Seller Studio
          </Link>
        </Card>
      </div>
    );
  }

  async function advanceFulfilment(sellerOrderId: string, nextStatus: "PACKED" | "SHIPPED" | "DELIVERED") {
    setFeedback(null);
    setErrorMsg(null);
    try {
      await apiRequest(`/api/v1/shops/${selectedShopId}/orders/${sellerOrderId}/fulfilment`, {
        method: "PATCH",
        body: JSON.stringify({ nextStatus }),
      });
      setFeedback(`Order moved to ${nextStatus}.`);
      await ordersQuery.refetch();
      await settlementsQuery.refetch();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to update fulfilment");
    }
  }

  async function reviewReturn(returnId: string, decision: "APPROVE" | "REJECT") {
    setFeedback(null);
    setErrorMsg(null);
    try {
      await apiRequest(`/api/v1/shops/${selectedShopId}/returns/${returnId}/review`, {
        method: "POST",
        body: JSON.stringify({
          decision,
          restockItems: decision === "APPROVE",
          issueRefundNow: decision === "APPROVE",
          reviewNotes: decision === "APPROVE" ? "Approved & restocked" : "Declined",
        }),
      });
      setFeedback(`Return request ${decision.toLowerCase()}d.`);
      await returnsQuery.refetch();
      await ordersQuery.refetch();
      await settlementsQuery.refetch();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to review return");
    }
  }

  async function issueSellerRefund(sellerOrderId: string, maxMinor: number) {
    setFeedback(null);
    setErrorMsg(null);
    try {
      await apiRequest(`/api/v1/shops/${selectedShopId}/orders/${sellerOrderId}/refund`, {
        method: "POST",
        body: JSON.stringify({
          amountMinor: maxMinor,
          reason: "Seller-approved order adjustment / sandbox refund",
          idempotencyKey: `sref-${sellerOrderId}-${Date.now()}`,
        }),
      });
      setFeedback("Sandbox refund processed via order adjustment ledger.");
      await ordersQuery.refetch();
      await settlementsQuery.refetch();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Refund failed");
    }
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-10 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <Badge tone="accent">Simulated Tracking &amp; Settlements</Badge>
          <h1 className="mt-1 text-2xl font-semibold text-[#163A32]">
            Orders, Returns &amp; Settlements
          </h1>
        </div>
        <select
          aria-label="Select storefront"
          value={selectedShopId}
          onChange={(e) => setSelectedShopId(e.target.value)}
          className="min-h-11 rounded-lg border border-[#D4CBB9] bg-white px-3 text-sm"
        >
          {identity.memberships.map((m) => (
            <option key={m.shop.id} value={m.shop.id}>
              {m.shop.name}
            </option>
          ))}
        </select>
      </div>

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

      {settlementsQuery.data ? (
        <Card className="grid gap-4 p-5 text-sm sm:grid-cols-3">
          <div>
            <p className="text-xs text-[#526059]">Accrued (Pending Delivery)</p>
            <p className="text-lg font-bold text-[#1B2420]">
              {formatInrMinor(Math.max(0, settlementsQuery.data.summary.accruedMinor))}
            </p>
          </div>
          <div>
            <p className="text-xs text-[#526059]">Settled (Simulated)</p>
            <p className="text-lg font-bold text-[#163A32]">
              {formatInrMinor(Math.max(0, settlementsQuery.data.summary.settledSimulatedMinor))}
            </p>
          </div>
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-xs text-[#526059]">Simulated Platform Fee</p>
              <p className="text-lg font-bold text-[#C2562D]">
                {formatInrMinor(Math.max(0, settlementsQuery.data.summary.commissionNetMinor))}
              </p>
            </div>
            <a
              href={`/api/v1/shops/${selectedShopId}/reports/settlements.csv`}
              className="inline-flex min-h-10 items-center rounded-lg border border-[#D4CBB9] px-3 text-xs font-medium text-[#1B2420] hover:bg-[#F2ECE1]"
            >
              Export CSV
            </a>
          </div>
        </Card>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-12">
        <Card className="space-y-4 p-6 lg:col-span-7">
          <h2 className="text-lg font-semibold text-[#1B2420]">Shop Order Queue</h2>
          {(ordersQuery.data?.orders ?? []).length === 0 ? (
            <p className="text-sm text-[#526059]">No orders received for this storefront yet.</p>
          ) : (
            <div className="space-y-3">
              {(ordersQuery.data?.orders ?? []).map((so) => (
                <div key={so.id} className="space-y-2 rounded-lg border border-[#E3DACB] p-4 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-[#1B2420]">{so.sellerOrderNumber}</span>
                    <div className="flex gap-2">
                      <Badge tone="brand">{so.fulfilmentStatus}</Badge>
                      <span className="font-semibold">{formatInrMinor(so.totalMinor)}</span>
                    </div>
                  </div>
                  <p className="text-xs text-[#526059]">
                    {so.lines.map((l) => `${l.productTitleSnapshot} × ${l.quantity}`).join(", ")}
                  </p>
                  <div className="flex flex-wrap gap-2 pt-1">
                    {so.fulfilmentStatus === "PENDING_FULFILMENT" ? (
                      <Button size="sm" onClick={() => advanceFulfilment(so.id, "PACKED")}>
                        Mark Packed
                      </Button>
                    ) : null}
                    {so.fulfilmentStatus === "PACKED" ? (
                      <Button size="sm" onClick={() => advanceFulfilment(so.id, "SHIPPED")}>
                        Mark Shipped
                      </Button>
                    ) : null}
                    {so.fulfilmentStatus === "SHIPPED" ? (
                      <Button size="sm" onClick={() => advanceFulfilment(so.id, "DELIVERED")}>
                        Mark Delivered
                      </Button>
                    ) : null}
                    {canApproveRefunds &&
                    so.refundStatus === "NONE" &&
                    so.fulfilmentStatus !== "PENDING_PAYMENT" ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => issueSellerRefund(so.id, so.totalMinor)}
                      >
                        Issue Sandbox Refund
                      </Button>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card className="space-y-4 p-6 lg:col-span-5">
          <h2 className="text-lg font-semibold text-[#1B2420]">Customer Return Requests</h2>
          {(returnsQuery.data?.returns ?? []).length === 0 ? (
            <p className="text-sm text-[#526059]">No return requests right now.</p>
          ) : (
            <div className="space-y-3">
              {(returnsQuery.data?.returns ?? []).map((ret) => (
                <div key={ret.id} className="space-y-2 rounded-lg border border-[#E3DACB] p-3 text-sm">
                  <div className="flex items-center justify-between">
                    <span className="font-medium">{ret.sellerOrder.sellerOrderNumber}</span>
                    <Badge tone="warning">{ret.status}</Badge>
                  </div>
                  <p className="text-xs text-[#526059]">
                    {ret.orderLine.productTitleSnapshot} × {ret.quantity} — {ret.reason}
                  </p>
                  {ret.status === "REQUESTED" ? (
                    <div className="flex gap-2">
                      <Button size="sm" onClick={() => reviewReturn(ret.id, "APPROVE")}>
                        Approve &amp; Refund
                      </Button>
                      <Button
                        size="sm"
                        variant="danger"
                        onClick={() => reviewReturn(ret.id, "REJECT")}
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
      </div>
    </div>
  );
}
