"use client";

import Link from "next/link";
import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Badge, Button, Card, FormField } from "@/components/ui";

function ResetPasswordInner() {
  const searchParams = useSearchParams();
  const initialToken = searchParams.get("token") ?? "";
  const [token, setToken] = useState(initialToken);
  const [newPassword, setNewPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function handleReset(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/auth/reset-password", {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          token: token.trim(),
          newPassword,
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { message?: string } | null;
        setErrorMsg(body?.message || "Invalid or expired reset token.");
        return;
      }
      setDone(true);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="mx-auto max-w-md space-y-5 px-4 py-10 sm:px-6">
      <div className="space-y-2">
        <Badge tone="brand">Complete Account Recovery</Badge>
        <h1 className="text-2xl font-semibold text-[#163A32]">Choose a new password</h1>
      </div>

      <Card className="p-6">
        {errorMsg ? (
          <div
            role="alert"
            className="mb-4 rounded-lg border border-[#F2C0C0] bg-[#FCEAEA] p-3 text-sm text-[#911E1E]"
          >
            {errorMsg}
          </div>
        ) : null}

        {done ? (
          <div
            role="status"
            className="space-y-3 rounded-lg border border-[#BBE0CA] bg-[#E4F4EB] p-4 text-sm text-[#165937]"
          >
            <p className="font-medium">Password updated cleanly. You may sign in now.</p>
            <Link href="/auth/login" className="inline-block font-semibold underline">
              Go to sign in
            </Link>
          </div>
        ) : (
          <form onSubmit={handleReset} className="space-y-4">
            <FormField
              id="reset-token"
              label="Recovery token"
              required
              value={token}
              onChange={(e) => setToken(e.target.value)}
            />
            <FormField
              id="reset-new-pw"
              label="New password (minimum 10 characters)"
              type="password"
              required
              minLength={10}
              autoComplete="new-password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
            />
            <Button type="submit" disabled={submitting} className="w-full">
              {submitting ? "Updating password..." : "Reset password"}
            </Button>
          </form>
        )}
      </Card>
    </div>
  );
}

export default function ResetPasswordPage() {
  return (
    <Suspense fallback={<div className="p-8 text-sm text-[#526059]">Loading recovery form...</div>}>
      <ResetPasswordInner />
    </Suspense>
  );
}
