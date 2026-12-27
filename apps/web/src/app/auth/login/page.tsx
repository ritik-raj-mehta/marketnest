"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Badge, Button, Card, FormField } from "@/components/ui";
import { clearCachedCsrfToken } from "@/lib/api-client";

const loginSchema = z.object({
  email: z.string().trim().email("Enter a valid email address"),
  password: z.string().min(1, "Password is required"),
});

type LoginValues = z.infer<typeof loginSchema>;

export default function LoginPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [serverError, setServerError] = useState<string | null>(null);
  const [mfaStep, setMfaStep] = useState(false);
  const [totpCode, setTotpCode] = useState("");
  const [mfaSubmitting, setMfaSubmitting] = useState(false);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginValues>({
    resolver: zodResolver(loginSchema),
  });

  async function onSubmit(values: LoginValues) {
    setServerError(null);
    const res = await fetch("/api/auth/sign-in/email", {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(values),
    });

    const data = (await res.json().catch(() => null)) as {
      twoFactorRedirect?: boolean;
      message?: string;
      error?: { message?: string };
    } | null;

    if (!res.ok) {
      setServerError(data?.message || data?.error?.message || "Invalid email or password.");
      return;
    }

    if (data?.twoFactorRedirect) {
      setMfaStep(true);
      return;
    }

    clearCachedCsrfToken();
    await queryClient.invalidateQueries({ queryKey: ["identity", "me"] });
    router.push("/account");
    router.refresh();
  }

  async function handleVerifyTotp(e: React.FormEvent) {
    e.preventDefault();
    setServerError(null);
    setMfaSubmitting(true);
    try {
      const res = await fetch("/api/auth/two-factor/verify-totp", {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code: totpCode.trim() }),
      });
      const data = (await res.json().catch(() => null)) as { message?: string } | null;
      if (!res.ok) {
        setServerError(data?.message || "Invalid authenticator code.");
        return;
      }
      clearCachedCsrfToken();
      await queryClient.invalidateQueries({ queryKey: ["identity", "me"] });
      router.push("/account");
      router.refresh();
    } finally {
      setMfaSubmitting(false);
    }
  }

  return (
    <div className="mx-auto max-w-md space-y-5 px-4 py-10 sm:px-6">
      <div className="space-y-2">
        <Badge tone="brand">Database-Backed Cookie Session</Badge>
        <h1 className="text-2xl font-semibold text-[#163A32]">Sign in to MarketNest</h1>
        <p className="text-sm text-[#526059]">
          One unified account for shopping, storefront management, and platform operations.
        </p>
      </div>

      <Card className="p-6">
        {serverError ? (
          <div
            role="alert"
            className="mb-4 rounded-lg border border-[#F2C0C0] bg-[#FCEAEA] px-3.5 py-2.5 text-sm text-[#911E1E]"
          >
            {serverError}
          </div>
        ) : null}

        {!mfaStep ? (
          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
            <FormField
              id="login-email"
              label="Email address"
              type="email"
              autoComplete="email"
              error={errors.email?.message}
              {...register("email")}
            />
            <FormField
              id="login-password"
              label="Password"
              type="password"
              autoComplete="current-password"
              error={errors.password?.message}
              {...register("password")}
            />
            <Button type="submit" disabled={isSubmitting} className="w-full">
              {isSubmitting ? "Signing in..." : "Sign in"}
            </Button>
            <div className="text-right">
              <Link
                href="/auth/forgot-password"
                className="text-xs font-medium text-[#163A32] hover:underline"
              >
                Forgot password?
              </Link>
            </div>
          </form>
        ) : (
          <form onSubmit={handleVerifyTotp} className="space-y-4">
            <p className="text-sm text-[#526059]">
              Two-factor authentication is enabled on this account. Enter the 6-digit code from your
              authenticator app.
            </p>
            <FormField
              id="login-totp"
              label="6-digit TOTP code"
              inputMode="numeric"
              autoComplete="one-time-code"
              value={totpCode}
              onChange={(e) => setTotpCode(e.target.value)}
              placeholder="123456"
            />
            <Button type="submit" disabled={mfaSubmitting} className="w-full">
              {mfaSubmitting ? "Verifying..." : "Verify TOTP code"}
            </Button>
          </form>
        )}
      </Card>

      <p className="text-center text-sm text-[#526059]">
        New to MarketNest?{" "}
        <Link href="/auth/register" className="font-medium text-[#163A32] underline">
          Create an account
        </Link>
      </p>
    </div>
  );
}
