"use client";

import { formatInrMinor } from "@marketnest/contracts";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { Badge, Button, Card, FormField } from "@/components/ui";
import { useIdentity } from "@/features/auth/use-session";
import { apiRequest } from "@/lib/api-client";

interface WishlistEntry {
  id: string;
  productId: string;
  product: {
    id: string;
    title: string;
    slug: string;
    shop: { name: string; slug: string };
    variants: Array<{ priceMinor: number }>;
  };
}

interface DisputeEntry {
  id: string;
  parentOrderId: string;
  subject: string;
  status: string;
  resolutionNotes: string | null;
  parentOrder: { orderNumber: string };
}

interface AddressRecord {
  id: string;
  label: string;
  fullName: string;
  phone: string;
  line1: string;
  city: string;
  state: string;
  postalCode: string;
  isDefault: boolean;
}

interface SessionRecord {
  id: string;
  createdAt: string;
  expiresAt: string;
  ipAddress: string | null;
  userAgent: string | null;
}

export default function AccountPage() {
  const { identity, isLoading, refetch } = useIdentity();
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [mfaPassword, setMfaPassword] = useState("");
  const [totpSetup, setTotpSetup] = useState<{ totpURI: string; backupCodes: string[] } | null>(
    null,
  );
  const [totpCode, setTotpCode] = useState("");

  const [inviteToken, setInviteToken] = useState("");

  const [addrLabel, setAddrLabel] = useState("Home");
  const [addrFullName, setAddrFullName] = useState("");
  const [addrPhone, setAddrPhone] = useState("");
  const [addrLine1, setAddrLine1] = useState("");
  const [addrCity, setAddrCity] = useState("");
  const [addrState, setAddrState] = useState("");
  const [addrPostalCode, setAddrPostalCode] = useState("");

  const addressesQuery = useQuery({
    queryKey: ["identity", "addresses"],
    enabled: Boolean(identity),
    queryFn: () => apiRequest<{ addresses: AddressRecord[] }>("/api/v1/identity/addresses"),
  });

  const sessionsQuery = useQuery({
    queryKey: ["identity", "sessions"],
    enabled: Boolean(identity),
    queryFn: () =>
      apiRequest<{ currentSessionId: string; sessions: SessionRecord[] }>("/api/v1/identity/sessions"),
  });

  const wishlistQuery = useQuery({
    queryKey: ["wishlist"],
    enabled: Boolean(identity),
    queryFn: () => apiRequest<{ items: WishlistEntry[] }>("/api/v1/wishlist"),
  });

  const disputesQuery = useQuery({
    queryKey: ["disputes", "mine"],
    enabled: Boolean(identity),
    queryFn: () => apiRequest<{ disputes: DisputeEntry[] }>("/api/v1/disputes/mine"),
  });

  if (isLoading) {
    return (
      <div className="mx-auto max-w-5xl px-4 py-10 sm:px-6">
        <p className="text-sm text-[#526059]">Loading account details...</p>
      </div>
    );
  }

  if (!identity) {
    return (
      <div className="mx-auto max-w-md space-y-4 px-4 py-10 sm:px-6">
        <h1 className="text-2xl font-semibold text-[#163A32]">Account</h1>
        <Card className="space-y-4 p-6">
          <p className="text-sm text-[#526059]">Sign in to manage addresses, sessions, and TOTP MFA.</p>
          <Link
            href="/auth/login"
            className="inline-flex min-h-11 items-center rounded-lg bg-[#163A32] px-4 text-sm font-medium text-white"
          >
            Go to sign in
          </Link>
        </Card>
      </div>
    );
  }

  async function handleEnableMfa(e: React.FormEvent) {
    e.preventDefault();
    setErrorMessage(null);
    setStatusMessage(null);
    const res = await fetch("/api/auth/two-factor/enable", {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ password: mfaPassword }),
    });
    const data = (await res.json().catch(() => null)) as {
      totpURI?: string;
      backupCodes?: string[];
      message?: string;
    } | null;
    if (!res.ok || !data?.totpURI) {
      setErrorMessage(data?.message || "Failed to initialize TOTP MFA.");
      return;
    }
    setTotpSetup({ totpURI: data.totpURI, backupCodes: data.backupCodes ?? [] });
    setMfaPassword("");
  }

  async function handleVerifySetupTotp(e: React.FormEvent) {
    e.preventDefault();
    setErrorMessage(null);
    const res = await fetch("/api/auth/two-factor/verify-totp", {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code: totpCode.trim() }),
    });
    if (!res.ok) {
      setErrorMessage("Invalid TOTP code.");
      return;
    }
    setTotpSetup(null);
    setTotpCode("");
    setStatusMessage("Two-factor authentication is now enabled on your account.");
    await refetch();
  }

  async function handleAddAddress(e: React.FormEvent) {
    e.preventDefault();
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      await apiRequest("/api/v1/identity/addresses", {
        method: "POST",
        body: JSON.stringify({
          label: addrLabel,
          fullName: addrFullName,
          phone: addrPhone,
          line1: addrLine1,
          city: addrCity,
          state: addrState,
          postalCode: addrPostalCode,
          countryCode: "IN",
          isDefault: (addressesQuery.data?.addresses.length ?? 0) === 0,
        }),
      });
      setAddrFullName("");
      setAddrPhone("");
      setAddrLine1("");
      setAddrCity("");
      setAddrState("");
      setAddrPostalCode("");
      await addressesQuery.refetch();
      setStatusMessage("Address saved.");
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Could not save address");
    }
  }

  async function handleDeleteAddress(id: string) {
    setErrorMessage(null);
    await apiRequest(`/api/v1/identity/addresses/${id}`, { method: "DELETE" });
    await addressesQuery.refetch();
  }

  async function handleSendVerificationEmail() {
    if (!identity) return;
    setErrorMessage(null);
    setStatusMessage(null);
    const res = await fetch("/api/auth/send-verification-email", {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: identity.user.email,
        callbackURL: `${window.location.origin}/account`,
      }),
    });
    if (!res.ok) {
      setErrorMessage("Could not queue verification email request.");
      return;
    }
    setStatusMessage(
      identity.capabilities.emailDeliveryMode === "dev_sink"
        ? "Email verification recorded safely in local dev mail sink (tokens redacted). Hosted delivery requires a verified email provider."
        : "Email verification delivery is currently blocked (no verified zero-cost hosted email provider connected).",
    );
  }

  async function handleRevokeSession(id: string) {
    setErrorMessage(null);
    await apiRequest(`/api/v1/identity/sessions/${id}`, { method: "DELETE" });
    await sessionsQuery.refetch();
    await refetch();
  }

  async function handleRemoveWishlist(productId: string) {
    setErrorMessage(null);
    await apiRequest(`/api/v1/wishlist/${productId}`, { method: "DELETE" });
    await wishlistQuery.refetch();
  }

  async function handleAcceptInvitation(e: React.FormEvent) {
    e.preventDefault();
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      await apiRequest("/api/v1/staff-invitations/accept", {
        method: "POST",
        body: JSON.stringify({ inviteToken: inviteToken.trim() }),
      });
      setInviteToken("");
      setStatusMessage("Shop staff invitation accepted.");
      await refetch();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Could not accept invitation");
    }
  }

  return (
    <div className="mx-auto max-w-5xl space-y-8 px-4 py-10 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-[#163A32]">{identity.user.name}</h1>
          <p className="text-sm text-[#526059]">{identity.user.email}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Badge tone={identity.user.emailVerified ? "success" : "warning"}>
            {identity.user.emailVerified ? "Email Verified" : "Email Unverified"}
          </Badge>
          <Badge tone={identity.user.twoFactorEnabled ? "success" : "warning"}>
            {identity.user.twoFactorEnabled ? "TOTP MFA Active" : "MFA Not Enabled"}
          </Badge>
          <Badge tone="neutral">Role: {identity.user.platformRole}</Badge>
        </div>
      </div>

      {!identity.user.emailVerified ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#E3DACB] bg-[#FAF7F2] px-4 py-3 text-sm text-[#47544D]">
          <span>
            Email verification is logged safely via{" "}
            <code>{identity.capabilities.emailDeliveryMode}</code> (no external email provider billed).
          </span>
          <Button size="sm" variant="secondary" onClick={handleSendVerificationEmail}>
            Request verification email
          </Button>
        </div>
      ) : null}

      {statusMessage ? (
        <div
          role="status"
          className="rounded-lg border border-[#BBE0CA] bg-[#E4F4EB] px-4 py-3 text-sm text-[#165937]"
        >
          {statusMessage}
        </div>
      ) : null}

      {errorMessage ? (
        <div
          role="alert"
          className="rounded-lg border border-[#F2C0C0] bg-[#FCEAEA] px-4 py-3 text-sm text-[#911E1E]"
        >
          {errorMessage}
        </div>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="space-y-4 p-6">
          <h2 className="text-lg font-semibold text-[#1B2420]">Two-Factor Authentication (TOTP)</h2>
          {identity.user.twoFactorEnabled ? (
            <p className="text-sm text-[#1B6B43]">
              MFA is active. Seller owner and administrative operations are unlocked for this account.
            </p>
          ) : (
            <>
              <p className="text-sm text-[#526059]">
                Required for shop owners, ownership transfers, and platform administrators.
              </p>
              {!totpSetup ? (
                <form onSubmit={handleEnableMfa} className="space-y-3">
                  <FormField
                    id="mfa-password"
                    label="Confirm current password"
                    type="password"
                    value={mfaPassword}
                    onChange={(e) => setMfaPassword(e.target.value)}
                  />
                  <Button type="submit">Generate TOTP Setup</Button>
                </form>
              ) : (
                <form onSubmit={handleVerifySetupTotp} className="space-y-3">
                  <div className="rounded-lg border border-[#E3DACB] bg-[#FAF7F2] p-3 text-xs break-all">
                    <p className="font-semibold text-[#1B2420]">Authenticator URI:</p>
                    <code>{totpSetup.totpURI}</code>
                  </div>
                  <FormField
                    id="verify-totp-code"
                    label="Enter 6-digit code to activate"
                    value={totpCode}
                    onChange={(e) => setTotpCode(e.target.value)}
                    placeholder="123456"
                  />
                  <Button type="submit">Verify &amp; Activate MFA</Button>
                </form>
              )}
            </>
          )}
        </Card>

        <Card className="space-y-4 p-6">
          <h2 className="text-lg font-semibold text-[#1B2420]">Accept Shop Staff Invitation</h2>
          <form onSubmit={handleAcceptInvitation} className="space-y-3">
            <FormField
              id="invite-token"
              label="Invitation token"
              value={inviteToken}
              onChange={(e) => setInviteToken(e.target.value)}
              placeholder="Paste token shared by shop owner"
            />
            <Button type="submit" variant="secondary">
              Accept invitation
            </Button>
          </form>

          {identity.memberships.length > 0 ? (
            <div className="space-y-2 border-t border-[#E3DACB] pt-4">
              <h3 className="text-sm font-semibold text-[#1B2420]">Your Shop Memberships</h3>
              {identity.memberships.map((m) => (
                <div
                  key={m.id}
                  className="flex items-center justify-between rounded-lg border border-[#E3DACB] px-3 py-2 text-sm"
                >
                  <div>
                    <p className="font-medium text-[#1B2420]">{m.shop.name}</p>
                    <p className="text-xs text-[#526059]">Role: {m.role.name}</p>
                  </div>
                  <Link href="/seller/team" className="text-xs font-medium text-[#163A32] underline">
                    Manage
                  </Link>
                </div>
              ))}
            </div>
          ) : null}
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="space-y-4 p-6">
          <h2 className="text-lg font-semibold text-[#1B2420]">Saved Delivery Addresses</h2>
          <div className="space-y-2">
            {(addressesQuery.data?.addresses ?? []).map((addr) => (
              <div
                key={addr.id}
                className="flex items-start justify-between gap-3 rounded-lg border border-[#E3DACB] p-3 text-sm"
              >
                <div>
                  <p className="font-medium text-[#1B2420]">
                    {addr.label} — {addr.fullName}
                  </p>
                  <p className="text-xs text-[#526059]">
                    {addr.line1}, {addr.city}, {addr.state} {addr.postalCode} • {addr.phone}
                  </p>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => handleDeleteAddress(addr.id)}
                  aria-label={`Remove ${addr.label} address`}
                >
                  Remove
                </Button>
              </div>
            ))}
          </div>

          <form onSubmit={handleAddAddress} className="grid gap-3 border-t border-[#E3DACB] pt-4 sm:grid-cols-2">
            <FormField
              id="addr-label"
              label="Label"
              value={addrLabel}
              onChange={(e) => setAddrLabel(e.target.value)}
            />
            <FormField
              id="addr-name"
              label="Recipient name"
              value={addrFullName}
              onChange={(e) => setAddrFullName(e.target.value)}
            />
            <FormField
              id="addr-phone"
              label="Phone"
              value={addrPhone}
              onChange={(e) => setAddrPhone(e.target.value)}
            />
            <FormField
              id="addr-pin"
              label="Postal code"
              value={addrPostalCode}
              onChange={(e) => setAddrPostalCode(e.target.value)}
            />
            <div className="sm:col-span-2">
              <FormField
                id="addr-line1"
                label="Street address"
                value={addrLine1}
                onChange={(e) => setAddrLine1(e.target.value)}
              />
            </div>
            <FormField
              id="addr-city"
              label="City"
              value={addrCity}
              onChange={(e) => setAddrCity(e.target.value)}
            />
            <FormField
              id="addr-state"
              label="State"
              value={addrState}
              onChange={(e) => setAddrState(e.target.value)}
            />
            <div className="sm:col-span-2">
              <Button type="submit" size="sm">
                Save address
              </Button>
            </div>
          </form>
        </Card>

        <Card className="space-y-4 p-6">
          <h2 className="text-lg font-semibold text-[#1B2420]">Active Sessions</h2>
          <div className="space-y-2">
            {(sessionsQuery.data?.sessions ?? []).map((sess) => {
              const isCurrent = sess.id === sessionsQuery.data?.currentSessionId;
              return (
                <div
                  key={sess.id}
                  className="flex items-center justify-between gap-3 rounded-lg border border-[#E3DACB] p-3 text-sm"
                >
                  <div className="min-w-0">
                    <p className="font-medium text-[#1B2420]">
                      {isCurrent ? "Current browser session" : "Active session"}
                    </p>
                    <p className="truncate text-xs text-[#526059]">
                      Expires {new Date(sess.expiresAt).toLocaleDateString()}
                    </p>
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => handleRevokeSession(sess.id)}
                  >
                    Revoke
                  </Button>
                </div>
              );
            })}
          </div>
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="space-y-4 p-6">
          <h2 className="text-lg font-semibold text-[#1B2420]">Saved Wishlist</h2>
          {(wishlistQuery.data?.items ?? []).length === 0 ? (
            <p className="text-sm text-[#526059]">
              No saved products yet. Browse <Link href="/marketplace" className="text-[#163A32] underline">Marketplace</Link> to save items.
            </p>
          ) : (
            <div className="space-y-2">
              {(wishlistQuery.data?.items ?? []).map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-3 rounded-lg border border-[#E3DACB] p-3 text-sm"
                >
                  <div className="min-w-0">
                    <Link
                      href={`/products/${item.product.id}`}
                      className="block truncate font-medium text-[#163A32] hover:underline"
                    >
                      {item.product.title}
                    </Link>
                    <p className="text-xs text-[#526059]">
                      {item.product.shop.name}
                      {item.product.variants[0]
                        ? ` • ${formatInrMinor(item.product.variants[0].priceMinor)}`
                        : ""}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => handleRemoveWishlist(item.product.id)}
                  >
                    Remove
                  </Button>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card className="space-y-4 p-6">
          <h2 className="text-lg font-semibold text-[#1B2420]">Support Disputes</h2>
          {(disputesQuery.data?.disputes ?? []).length === 0 ? (
            <p className="text-sm text-[#526059]">No open or historical order disputes.</p>
          ) : (
            <div className="space-y-2">
              {(disputesQuery.data?.disputes ?? []).map((d) => (
                <div key={d.id} className="space-y-1 rounded-lg border border-[#E3DACB] p-3 text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <Link
                      href={`/orders/${d.parentOrderId}`}
                      className="font-medium text-[#163A32] hover:underline"
                    >
                      {d.subject}
                    </Link>
                    <Badge tone={d.status === "RESOLVED" ? "success" : "warning"}>{d.status}</Badge>
                  </div>
                  <p className="text-xs text-[#526059]">Order {d.parentOrder.orderNumber}</p>
                  {d.resolutionNotes ? (
                    <p className="text-xs text-[#47544D]">Resolution: {d.resolutionNotes}</p>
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
