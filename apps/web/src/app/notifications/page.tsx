"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { Badge, Button, Card } from "@/components/ui";
import { useIdentity } from "@/features/auth/use-session";
import { apiRequest } from "@/lib/api-client";

interface NotificationItem {
  id: string;
  type: string;
  title: string;
  body: string;
  linkPath: string | null;
  readAt: string | null;
  createdAt: string;
}

interface NotificationsResponse {
  notifications: NotificationItem[];
  unreadCount: number;
  emailDeliveryMode: string;
  note: string;
}

export default function NotificationsPage() {
  const { identity, isLoading } = useIdentity();
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const notifQuery = useQuery({
    queryKey: ["notifications"],
    enabled: Boolean(identity),
    retry: false,
    queryFn: () => apiRequest<NotificationsResponse>("/api/v1/notifications"),
  });

  if (isLoading) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6">
        <p className="text-sm text-[#526059]">Loading notifications...</p>
      </div>
    );
  }

  if (!identity) {
    return (
      <div className="mx-auto max-w-xl space-y-4 px-4 py-10 sm:px-6">
        <h1 className="text-2xl font-semibold text-[#163A32]">Notifications Inbox</h1>
        <Card className="p-6 text-sm text-[#526059]">
          Sign in to inspect your order updates, support replies, and storefront alerts.{" "}
          <Link href="/auth/login" className="font-semibold text-[#163A32] underline">
            Sign in
          </Link>
        </Card>
      </div>
    );
  }

  async function markOneRead(notificationId: string) {
    setFeedback(null);
    setErrorMsg(null);
    try {
      await apiRequest(`/api/v1/notifications/${notificationId}/read`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      await notifQuery.refetch();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not update notification");
    }
  }

  async function markAllRead() {
    setFeedback(null);
    setErrorMsg(null);
    try {
      const res = await apiRequest<{ markedRead: number }>("/api/v1/notifications/read-all", {
        method: "POST",
        body: JSON.stringify({}),
      });
      setFeedback(`Marked ${res.markedRead} notification(s) as read.`);
      await notifQuery.refetch();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not mark all notifications as read");
    }
  }

  const data = notifQuery.data;

  return (
    <div className="mx-auto max-w-4xl space-y-6 px-4 py-10 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <Badge tone="brand">Unread: {data?.unreadCount ?? 0}</Badge>
          <h1 className="mt-1 text-2xl font-semibold text-[#163A32]">Notifications Inbox</h1>
          <p className="text-xs text-[#526059]">
            Email sink mode: <code>{data?.emailDeliveryMode ?? "dev_sink"}</code> — {data?.note}
          </p>
        </div>
        {(data?.unreadCount ?? 0) > 0 ? (
          <Button size="sm" variant="secondary" onClick={markAllRead}>
            Mark all as read
          </Button>
        ) : null}
      </div>

      {feedback ? (
        <div role="status" className="rounded-lg border border-[#BBE0CA] bg-[#E4F4EB] p-3 text-sm text-[#165937]">
          {feedback}
        </div>
      ) : null}
      {errorMsg || notifQuery.isError ? (
        <div role="alert" className="rounded-lg border border-[#F2C0C0] bg-[#FCEAEA] p-3 text-sm text-[#911E1E]">
          {errorMsg ||
            (notifQuery.error instanceof Error
              ? notifQuery.error.message
              : "Could not load notifications right now.")}
        </div>
      ) : null}

      <div className="space-y-3">
        {notifQuery.isError ? null : (data?.notifications ?? []).length === 0 ? (
          <Card className="p-6 text-sm text-[#526059]">
            No notifications yet. Order updates, moderation notices, and dispute resolutions appear here.
          </Card>
        ) : (
          (data?.notifications ?? []).map((n) => (
            <Card
              key={n.id}
              className={`flex flex-col justify-between gap-4 p-5 sm:flex-row sm:items-center ${
                n.readAt ? "opacity-80" : "border-[#163A32]/40 bg-[#FAF7F2]"
              }`}
            >
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={n.readAt ? "neutral" : "accent"}>{n.type}</Badge>
                  {!n.readAt ? <Badge tone="brand">Unread</Badge> : null}
                  <span className="text-xs text-[#526059]">
                    {new Date(n.createdAt).toLocaleString()}
                  </span>
                </div>
                <h2 className="text-sm font-semibold text-[#1B2420]">{n.title}</h2>
                <p className="text-sm text-[#47544D]">{n.body}</p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {n.linkPath ? (
                  <Link
                    href={n.linkPath}
                    className="inline-flex min-h-11 items-center rounded-lg border border-[#D4CBB9] bg-white px-3 text-xs font-medium text-[#163A32] hover:bg-[#F2ECE1]"
                  >
                    Open
                  </Link>
                ) : null}
                {!n.readAt ? (
                  <Button size="sm" variant="secondary" onClick={() => markOneRead(n.id)}>
                    Mark read
                  </Button>
                ) : null}
              </div>
            </Card>
          ))
        )}
      </div>
    </div>
  );
}
