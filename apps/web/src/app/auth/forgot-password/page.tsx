"use client";

import Link from "next/link";
import { useState } from "react";
import { Badge, Button, Card, FormField } from "@/components/ui";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function handleRequestReset(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/auth/request-password-reset", {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: email.trim(),
          redirectTo: `${window.location.origin}/auth/reset-password`,
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { message?: string } | null;
        setErrorMsg(body?.message || "Could not process password recovery request.");
        return;
      }
      setSubmitted(true);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="mx-auto max-w-md space-y-5 px-4 py-10 sm:px-6">
      <div className="space-y-2">
        <Badge tone="accent">Account Recovery (Demo Sink)</Badge>
        <h1 className="text-2xl font-semibold text-[#163A32]">Reset your password</h1>
        <p className="text-sm text-[#526059]">
          In hosted free-tier mode without verified external email (<code>EMAIL_MODE=blocked</code>
          ), outbound recovery email delivery is blocked cleanly. Locally (<code>dev_sink</code>),
          delivery status is logged in <code>email_outbox</code> with secrets redacted.
        </p>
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

        {submitted ? (
          <div
            role="status"
            className="space-y-3 rounded-lg border border-[#BBE0CA] bg-[#E4F4EB] p-4 text-sm text-[#165937]"
          >
            <p className="font-medium">
              If an account matches that address, a recovery instruction was processed without
              exposing secrets or recovery tokens in browser responses or logs.
            </p>
            <p className="text-xs">
              Verify delivery state in <code>email_outbox</code>; self-service token dispatch
              requires a verified zero-cost domain email provider.
            </p>
          </div>
        ) : (
          <form onSubmit={handleRequestReset} className="space-y-4">
            <FormField
              id="forgot-email"
              label="Account email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            <Button type="submit" disabled={submitting} className="w-full">
              {submitting ? "Submitting request..." : "Send reset instructions"}
            </Button>
          </form>
        )}
      </Card>

      <p className="text-center text-sm text-[#526059]">
        <Link href="/auth/login" className="font-medium text-[#163A32] underline">
          Back to sign in
        </Link>
      </p>
    </div>
  );
}
