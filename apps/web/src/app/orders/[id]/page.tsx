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

  const detailQuery = useQuery({
    queryKey: ["orders", params.id],
    enabled: Boolean(identity && params.id),
    queryFn: () => apiRequest<OrderDetailResponse>(`/api/v1/orders/${params.id}`),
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

  async function handleQuickReview(sellerOrderId: string, productId: string) {
    setFeedback(null);
    setErrorMsg(null);
    try {
      await apiRequest(`/api/v1/orders/seller-orders/${sellerOrderId}/reviews`, {
        method: "POST",
        body: JSON.stringify({
          productId,
          rating: 5,
          title: "Verified buyer feedback",
          body: "Received as described in the MarketNest craft demonstration.",
        }),
      });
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
                        onClick={() => handleQuickReview(so.id, line.productId)}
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
    </div>
  );
}
