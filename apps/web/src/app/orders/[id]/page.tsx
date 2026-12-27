"use client";

import { formatInrMinor } from "@marketnest/contracts";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { Badge, Button, Card } from "@/components/ui";
import { useIdentity } from "@/features/auth/use-session";
import { apiRequest } from "@/lib/api-client";

interface OrderDetailResponse {
  order: {
    id: string;
    orderNumber: string;
    subtotalMinor: number;
    discountMinor: number;
    shippingMinor: number;
    totalMinor: number;
    paymentStatus: string;
    overallStatus: string;
    createdAt: string;
    sellerOrders: Array<{
      id: string;
      sellerOrderNumber: string;
      totalMinor: number;
      fulfilmentStatus: string;
      refundStatus: string;
      shop: { name: string; slug: string };
      shipment: { carrier: string; trackingCode: string; status: string } | null;
      lines: Array<{
        id: string;
        productId: string;
        productTitleSnapshot: string;
        variantTitleSnapshot: string;
        quantity: number;
        netTotalMinor: number;
      }>;
    }>;
    refunds: Array<{ id: string; amountMinor: number; status: string; reason: string }>;
  };
}

export default function OrderDetailPage() {
  const params = useParams<{ id: string }>();
  const { identity } = useIdentity();
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [disputeSubject, setDisputeSubject] = useState("");
  const [disputeBody, setDisputeBody] = useState("");
  const [reviewDraft, setReviewDraft] = useState<{
    sellerOrderId: string;
    productId: string;
    productTitle: string;
    rating: number;
    title: string;
    body: string;
  } | null>(null);

  const detailQuery = useQuery({
    queryKey: ["orders", params.id],
    enabled: Boolean(identity && params.id),
    queryFn: () => apiRequest<OrderDetailResponse>(`/api/v1/orders/${params.id}`),
  });

  const disputesQuery = useQuery({
    queryKey: ["disputes", "mine"],
    enabled: Boolean(identity),
    queryFn: () =>
      apiRequest<{
        disputes: Array<{
          id: string;
          parentOrderId: string;
          subject: string;
          status: string;
          resolutionNotes: string | null;
        }>;
      }>("/api/v1/disputes/mine"),
  });

  if (!identity) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6">
        <Card className="p-6 text-sm text-[#526059]">Sign in to view this order.</Card>
      </div>
    );
  }

  const order = detailQuery.data?.order;
  if (detailQuery.isLoading) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6">
        <p className="text-sm text-[#526059]">Loading order details...</p>
      </div>
    );
  }
  if (!order) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6">
        <Card className="p-6 text-sm text-[#526059]">Order not found.</Card>
      </div>
    );
  }

  async function handleCancelSellerOrder(sellerOrderId: string) {
    setFeedback(null);
    setErrorMsg(null);
    try {
      await apiRequest(`/api/v1/orders/${order!.id}/seller-orders/${sellerOrderId}/cancel`, {
        method: "POST",
        body: JSON.stringify({ reason: "Customer requested cancellation via order view" }),
      });
      setFeedback("Seller order canceled and eligible sandbox refund queued.");
      await detailQuery.refetch();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not cancel order");
    }
  }

  async function handleRequestReturn(sellerOrderId: string, orderLineId: string) {
    setFeedback(null);
    setErrorMsg(null);
    try {
      await apiRequest("/api/v1/returns", {
        method: "POST",
        body: JSON.stringify({
          sellerOrderId,
          orderLineId,
          quantity: 1,
          reason: "Requested return via customer order page",
        }),
      });
      setFeedback("Return request submitted to the storefront.");
      await detailQuery.refetch();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not request return");
    }
  }

  async function handleSubmitDispute(e: React.FormEvent) {
    e.preventDefault();
    if (!order) return;
    setFeedback(null);
    setErrorMsg(null);
    try {
      await apiRequest("/api/v1/disputes", {
        method: "POST",
        body: JSON.stringify({
          parentOrderId: order.id,
          subject: disputeSubject,
          description: disputeBody,
        }),
      });
      setDisputeSubject("");
      setDisputeBody("");
      setFeedback("Support dispute opened. Our support team will reply via your notifications inbox.");
      await disputesQuery.refetch();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not open support dispute");
    }
  }

  async function handleSubmitReview(e: React.FormEvent) {
    e.preventDefault();
    if (!reviewDraft) return;
    setFeedback(null);
    setErrorMsg(null);
    try {
      await apiRequest(`/api/v1/orders/seller-orders/${reviewDraft.sellerOrderId}/reviews`, {
        method: "POST",
        body: JSON.stringify({
          productId: reviewDraft.productId,
          rating: reviewDraft.rating,
          title: reviewDraft.title,
          body: reviewDraft.body,
        }),
      });
      setReviewDraft(null);
      setFeedback("Verified purchase review published.");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not submit review");
    }
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-4 py-10 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <Link href="/orders" className="text-xs font-medium text-[#163A32] underline">
            ← Back to orders
          </Link>
          <h1 className="mt-1 text-2xl font-semibold text-[#163A32]">{order.orderNumber}</h1>
        </div>
        <div className="flex items-center gap-2">
          <Badge tone={order.paymentStatus === "PAID" ? "success" : "warning"}>
            {order.paymentStatus}
          </Badge>
          <Badge tone="accent">Demo — no real payments</Badge>
        </div>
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

      <Card className="grid gap-3 p-5 text-sm sm:grid-cols-4">
        <div>
          <p className="text-xs text-[#526059]">Subtotal</p>
          <p className="font-semibold">{formatInrMinor(order.subtotalMinor)}</p>
        </div>
        <div>
          <p className="text-xs text-[#526059]">Discount</p>
          <p className="font-semibold">-{formatInrMinor(order.discountMinor)}</p>
        </div>
        <div>
          <p className="text-xs text-[#526059]">Delivery</p>
          <p className="font-semibold">{formatInrMinor(order.shippingMinor)}</p>
        </div>
        <div>
          <p className="text-xs text-[#526059]">Total</p>
          <p className="font-bold text-[#163A32]">{formatInrMinor(order.totalMinor)}</p>
        </div>
      </Card>

      {order.sellerOrders.map((so) => (
        <Card key={so.id} className="space-y-4 p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <Link href={`/stores/${so.shop.slug}`} className="font-semibold text-[#163A32] hover:underline">
                {so.shop.name}
              </Link>
              <p className="text-xs text-[#526059]">Seller Order {so.sellerOrderNumber}</p>
            </div>
            <div className="flex gap-2">
              <Badge tone="brand">{so.fulfilmentStatus}</Badge>
              {so.refundStatus !== "NONE" ? <Badge tone="warning">{so.refundStatus}</Badge> : null}
            </div>
          </div>

          <div className="space-y-2 border-t border-[#E3DACB] pt-3 text-sm">
            {so.lines.map((line) => (
              <div key={line.id} className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  {line.productTitleSnapshot} ({line.variantTitleSnapshot}) × {line.quantity}
                </span>
                <div className="flex items-center gap-2">
                  <span className="font-medium">{formatInrMinor(line.netTotalMinor)}</span>
                  {so.fulfilmentStatus === "DELIVERED" ? (
                    <>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => handleRequestReturn(so.id, line.id)}
                      >
                        Request Return
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          setReviewDraft({
                            sellerOrderId: so.id,
                            productId: line.productId,
                            productTitle: line.productTitleSnapshot,
                            rating: 5,
                            title: "",
                            body: "",
                          })
                        }
                      >
                        Leave Review
                      </Button>
                    </>
                  ) : null}
                </div>
              </div>
            ))}
          </div>

          {so.fulfilmentStatus === "PENDING_FULFILMENT" || so.fulfilmentStatus === "PACKED" ? (
            <div>
              <Button size="sm" variant="danger" onClick={() => handleCancelSellerOrder(so.id)}>
                Cancel Seller Order
              </Button>
            </div>
          ) : null}

          {so.shipment ? (
            <div className="rounded-lg border border-[#E3DACB] bg-[#FAF7F2] p-3 text-xs text-[#526059]">
              Simulated Delivery Tracking: <strong>{so.shipment.carrier}</strong> • Code{" "}
              <code>{so.shipment.trackingCode}</code> • Status: {so.shipment.status}
            </div>
          ) : null}
        </Card>
      ))}

      {order.refunds.length > 0 ? (
        <Card className="space-y-2 p-6">
          <h2 className="text-base font-semibold text-[#1B2420]">Refunds</h2>
          {order.refunds.map((ref) => (
            <div key={ref.id} className="flex justify-between text-sm">
              <span>{ref.reason}</span>
              <span className="font-semibold">
                {formatInrMinor(ref.amountMinor)} ({ref.status})
              </span>
            </div>
          ))}
        </Card>
      ) : null}

      {reviewDraft ? (
        <Card className="space-y-3 border-[#163A32] p-6">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-[#163A32]">
              Write Verified Review: {reviewDraft.productTitle}
            </h2>
            <Button size="sm" variant="ghost" onClick={() => setReviewDraft(null)}>
              Close
            </Button>
          </div>
          <form onSubmit={handleSubmitReview} className="space-y-3">
            <div>
              <label htmlFor="rev-rating" className="block text-xs font-medium text-[#1B2420]">
                Rating (1 to 5 stars)
              </label>
              <select
                id="rev-rating"
                value={reviewDraft.rating}
                onChange={(e) =>
                  setReviewDraft((prev) => (prev ? { ...prev, rating: Number(e.target.value) } : null))
                }
                className="mt-1 min-h-11 rounded-lg border border-[#D4CBB9] bg-white px-3 text-sm"
              >
                <option value={5}>5 — Excellent craft</option>
                <option value={4}>4 — Good</option>
                <option value={3}>3 — Average</option>
                <option value={2}>2 — Below expectations</option>
                <option value={1}>1 — Poor</option>
              </select>
            </div>
            <div>
              <label htmlFor="rev-title" className="block text-xs font-medium text-[#1B2420]">
                Headline
              </label>
              <input
                id="rev-title"
                type="text"
                required
                minLength={3}
                maxLength={120}
                value={reviewDraft.title}
                onChange={(e) =>
                  setReviewDraft((prev) => (prev ? { ...prev, title: e.target.value } : null))
                }
                placeholder="Clean casting & accurate weight"
                className="mt-1 min-h-11 w-full rounded-lg border border-[#D4CBB9] bg-white px-3 text-sm"
              />
            </div>
            <div>
              <label htmlFor="rev-body" className="block text-xs font-medium text-[#1B2420]">
                Review details
              </label>
              <textarea
                id="rev-body"
                required
                minLength={10}
                maxLength={2000}
                rows={3}
                value={reviewDraft.body}
                onChange={(e) =>
                  setReviewDraft((prev) => (prev ? { ...prev, body: e.target.value } : null))
                }
                placeholder="Share craftsmanship or packaging feedback..."
                className="mt-1 w-full rounded-lg border border-[#D4CBB9] bg-white p-3 text-sm"
              />
            </div>
            <Button type="submit" size="sm">
              Publish Verified Review
            </Button>
          </form>
        </Card>
      ) : null}

      <Card className="space-y-3 p-6">
        <h2 className="text-base font-semibold text-[#1B2420]">Need help? Open Support Dispute</h2>
        {(disputesQuery.data?.disputes ?? []).filter((d) => d.parentOrderId === order.id).length >
        0 ? (
          <div className="space-y-2 border-b border-[#E3DACB] pb-3">
            {(disputesQuery.data?.disputes ?? [])
              .filter((d) => d.parentOrderId === order.id)
              .map((d) => (
                <div key={d.id} className="rounded-lg border border-[#E3DACB] bg-[#FAF7F2] p-3 text-xs">
                  <div className="flex items-center justify-between font-medium">
                    <span>{d.subject}</span>
                    <Badge tone={d.status === "RESOLVED" ? "success" : "warning"}>{d.status}</Badge>
                  </div>
                  {d.resolutionNotes ? (
                    <p className="mt-1 text-[#47544D]">Support note: {d.resolutionNotes}</p>
                  ) : null}
                </div>
              ))}
          </div>
        ) : null}
        <form onSubmit={handleSubmitDispute} className="space-y-3">
          <div>
            <label htmlFor="dispute-subject" className="block text-xs font-medium text-[#1B2420]">
              Subject
            </label>
            <input
              id="dispute-subject"
              type="text"
              required
              minLength={4}
              maxLength={140}
              value={disputeSubject}
              onChange={(e) => setDisputeSubject(e.target.value)}
              placeholder="e.g. Damaged packaging or delayed shipment"
              className="mt-1 min-h-11 w-full rounded-lg border border-[#D4CBB9] bg-white px-3 text-sm"
            />
          </div>
          <div>
            <label htmlFor="dispute-body" className="block text-xs font-medium text-[#1B2420]">
              Details
            </label>
            <textarea
              id="dispute-body"
              required
              minLength={10}
              maxLength={2000}
              rows={3}
              value={disputeBody}
              onChange={(e) => setDisputeBody(e.target.value)}
              placeholder="Describe the issue clearly for platform support..."
              className="mt-1 w-full rounded-lg border border-[#D4CBB9] bg-white p-3 text-sm"
            />
          </div>
          <Button type="submit" size="sm" variant="secondary">
            Submit Support Dispute
          </Button>
        </form>
      </Card>
    </div>
  );
}
