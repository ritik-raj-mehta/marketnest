"use client";

import { formatInrMinor } from "@marketnest/contracts";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { Badge, Card } from "@/components/ui";
import { useIdentity } from "@/features/auth/use-session";
import { apiRequest } from "@/lib/api-client";

interface OrderListItem {
  id: string;
  orderNumber: string;
  totalMinor: number;
  paymentStatus: string;
  overallStatus: string;
  createdAt: string;
  sellerOrders: Array<{
    id: string;
    sellerOrderNumber: string;
    fulfilmentStatus: string;
    shop: { name: string };
  }>;
}

export default function OrdersPage() {
  const { identity, isLoading } = useIdentity();

  const ordersQuery = useQuery({
    queryKey: ["orders", "mine"],
    enabled: Boolean(identity),
    queryFn: () => apiRequest<{ orders: OrderListItem[] }>("/api/v1/orders"),
  });

  if (isLoading) {
    return (
      <div className="mx-auto max-w-5xl px-4 py-10 sm:px-6">
        <p className="text-sm text-[#526059]">Loading orders...</p>
      </div>
    );
  }

  if (!identity) {
    return (
      <div className="mx-auto max-w-md space-y-4 px-4 py-10 sm:px-6">
        <h1 className="text-2xl font-semibold text-[#163A32]">Your Orders</h1>
        <Card className="p-6 text-sm text-[#526059]">
          Sign in to track your orders and shipments.
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-4 py-10 sm:px-6">
      <div>
        <Badge tone="brand">Order History</Badge>
        <h1 className="mt-1 text-2xl font-semibold text-[#163A32]">Your Orders</h1>
      </div>

      {(ordersQuery.data?.orders ?? []).length === 0 ? (
        <Card className="p-8 text-center text-sm text-[#526059]">No orders placed yet.</Card>
      ) : (
        <div className="space-y-4">
          {(ordersQuery.data?.orders ?? []).map((order) => (
            <Card key={order.id} className="space-y-3 p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <Link
                    href={`/orders/${order.id}`}
                    className="text-base font-semibold text-[#163A32] hover:underline"
                  >
                    {order.orderNumber}
                  </Link>
                  <p className="text-xs text-[#526059]">
                    Placed {new Date(order.createdAt).toLocaleString()}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Badge tone={order.paymentStatus === "PAID" ? "success" : "warning"}>
                    {order.paymentStatus}
                  </Badge>
                  <span className="font-bold text-[#1B2420]">
                    {formatInrMinor(order.totalMinor)}
                  </span>
                </div>
              </div>

              <div className="space-y-1 border-t border-[#E3DACB] pt-3 text-xs text-[#526059]">
                {order.sellerOrders.map((so) => (
                  <div key={so.id} className="flex justify-between">
                    <span>
                      {so.shop.name} ({so.sellerOrderNumber})
                    </span>
                    <span className="font-medium text-[#1B2420]">{so.fulfilmentStatus}</span>
                  </div>
                ))}
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
