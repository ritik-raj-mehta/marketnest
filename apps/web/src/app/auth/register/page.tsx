"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { passwordSchema } from "@marketnest/contracts";
import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Badge, Button, Card, FormField } from "@/components/ui";
import { clearCachedCsrfToken } from "@/lib/api-client";

const registerSchema = z.object({
  name: z.string().trim().min(2, "Enter your full name").max(80),
  email: z.string().trim().email("Enter a valid email address"),
  password: passwordSchema,
});

type RegisterValues = z.infer<typeof registerSchema>;

export default function RegisterPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [serverError, setServerError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<RegisterValues>({
    resolver: zodResolver(registerSchema),
  });

  async function onSubmit(values: RegisterValues) {
    setServerError(null);
    const res = await fetch("/api/auth/sign-up/email", {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(values),
    });

    const data = (await res.json().catch(() => null)) as {
      message?: string;
      error?: { message?: string };
    } | null;

    if (!res.ok) {
      setServerError(data?.message || data?.error?.message || "Unable to create account.");
      return;
    }

    clearCachedCsrfToken();
    await queryClient.invalidateQueries({ queryKey: ["identity", "me"] });
    router.push("/account");
    router.refresh();
  }

  return (
    <div className="mx-auto max-w-md space-y-5 px-4 py-10 sm:px-6">
      <div className="space-y-2">
        <Badge tone="brand">Customer &amp; Seller Registration</Badge>
        <h1 className="text-2xl font-semibold text-[#163A32]">Create your MarketNest account</h1>
        <p className="text-sm text-[#526059]">
          Portfolio demo only. Use synthetic test details; passwords require at least 10 characters.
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

        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
          <FormField
            id="reg-name"
            label="Full name"
            autoComplete="name"
            error={errors.name?.message}
            {...register("name")}
          />
          <FormField
            id="reg-email"
            label="Email address"
            type="email"
            autoComplete="email"
            error={errors.email?.message}
            {...register("email")}
          />
          <FormField
            id="reg-password"
            label="Password"
            type="password"
            autoComplete="new-password"
            hint="Minimum 10 characters."
            error={errors.password?.message}
            {...register("password")}
          />
          <Button type="submit" disabled={isSubmitting} className="w-full">
            {isSubmitting ? "Creating account..." : "Create account"}
          </Button>
        </form>
      </Card>

      <p className="text-center text-sm text-[#526059]">
        Already registered?{" "}
        <Link href="/auth/login" className="font-medium text-[#163A32] underline">
          Sign in
        </Link>
      </p>
    </div>
  );
}
