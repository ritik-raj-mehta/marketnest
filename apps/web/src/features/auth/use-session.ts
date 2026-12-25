"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest, clearCachedCsrfToken } from "@/lib/api-client";

export interface IdentityMembership {
  id: string;
  shop: {
    id: string;
    slug: string;
    name: string;
    status: string;
  };
  role: {
    id: string;
    key: string;
    name: string;
    isSystem: boolean;
    maxRefundLimitMinor: number | null;
  };
  permissions: string[];
}

export interface IdentityResponse {
  user: {
    id: string;
    name: string;
    email: string;
    emailVerified: boolean;
    twoFactorEnabled: boolean;
    platformRole: "USER" | "MODERATOR" | "SUPPORT" | "SUPER_ADMIN";
  };
  session: {
    id: string;
    expiresAt: string;
  };
  capabilities: {
    emailDeliveryMode: "dev_sink" | "blocked";
    paymentsMode: "simulator" | "razorpay_test";
  };
  memberships: IdentityMembership[];
}

export function useIdentity() {
  const queryClient = useQueryClient();

  const query = useQuery<IdentityResponse | null>({
    queryKey: ["identity", "me"],
    queryFn: async () => {
      const res = await fetch("/api/v1/identity/me", {
        credentials: "include",
        cache: "no-store",
      });
      if (res.status === 401) {
        return null;
      }
      if (!res.ok) {
        throw new Error(`Failed to load identity (${res.status})`);
      }
      return (await res.json()) as IdentityResponse;
    },
    retry: false,
    staleTime: 15_000,
  });

  async function signOut() {
    await fetch("/api/auth/sign-out", {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    clearCachedCsrfToken();
    queryClient.setQueryData(["identity", "me"], null);
    await queryClient.invalidateQueries();
  }

  return {
    identity: query.data ?? null,
    isLoading: query.isLoading,
    refetch: query.refetch,
    signOut,
    apiRequest,
  };
}
