"use client";

import { SHOP_CAPABILITIES, type ShopCapability } from "@marketnest/contracts";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Badge, Button, Card, FormField } from "@/components/ui";
import { useIdentity } from "@/features/auth/use-session";
import { apiRequest } from "@/lib/api-client";

interface RoleItem {
  id: string;
  key: string;
  name: string;
  isSystem: boolean;
  maxRefundLimitMinor: number | null;
  capabilities: string[];
}

interface StaffMember {
  id: string;
  user: { id: string; name: string; email: string; twoFactorEnabled: boolean };
  role: { id: string; key: string; name: string; isSystem: boolean };
}

interface AuditEntryItem {
  id: string;
  action: string;
  targetType: string;
  createdAt: string;
  actorUser: { name: string; email: string } | null;
}

export default function SellerTeamPage() {
  const { identity, isLoading, refetch } = useIdentity();
  const [selectedShopId, setSelectedShopId] = useState<string>("");
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastInviteToken, setLastInviteToken] = useState<string | null>(null);

  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRoleId, setInviteRoleId] = useState("");

  const [roleKey, setRoleKey] = useState("");
  const [roleName, setRoleName] = useState("");
  const [maxRefundInr, setMaxRefundInr] = useState("0");
  const [selectedCaps, setSelectedCaps] = useState<ShopCapability[]>(["orders.read"]);
  const [transferTargetMembershipId, setTransferTargetMembershipId] = useState("");
  const [confirmTransfer, setConfirmTransfer] = useState(false);

  useEffect(() => {
    if (!selectedShopId && identity?.memberships.length) {
      setSelectedShopId(identity.memberships[0]!.shop.id);
    }
  }, [identity, selectedShopId]);

  const rolesQuery = useQuery({
    queryKey: ["shop", selectedShopId, "roles"],
    enabled: Boolean(selectedShopId),
    queryFn: () => apiRequest<{ roles: RoleItem[] }>(`/api/v1/shops/${selectedShopId}/roles`),
  });

  const staffQuery = useQuery({
    queryKey: ["shop", selectedShopId, "staff"],
    enabled: Boolean(selectedShopId),
    queryFn: () => apiRequest<{ members: StaffMember[] }>(`/api/v1/shops/${selectedShopId}/staff`),
  });

  const auditQuery = useQuery({
    queryKey: ["shop", selectedShopId, "audit"],
    enabled: Boolean(selectedShopId),
    queryFn: () => apiRequest<{ entries: AuditEntryItem[] }>(`/api/v1/shops/${selectedShopId}/audit`),
  });

  if (isLoading) {
    return (
      <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
        <p className="text-sm text-[#526059]">Loading shop permissions...</p>
      </div>
    );
  }

  if (!identity) {
    return (
      <div className="mx-auto max-w-md space-y-4 px-4 py-10 sm:px-6">
        <h1 className="text-2xl font-semibold text-[#163A32]">Shop Staff &amp; Roles</h1>
        <Card className="space-y-3 p-6">
          <p className="text-sm text-[#526059]">Sign in to manage shop staff and roles.</p>
          <Link
            href="/auth/login"
            className="inline-flex min-h-11 items-center rounded-lg bg-[#163A32] px-4 text-sm font-medium text-white"
          >
            Sign in
          </Link>
        </Card>
      </div>
    );
  }

  if (identity.memberships.length === 0) {
    return (
      <div className="mx-auto max-w-3xl space-y-4 px-4 py-10 sm:px-6">
        <h1 className="text-2xl font-semibold text-[#163A32]">Shop Staff &amp; Roles</h1>
        <Card className="p-6 text-sm text-[#526059]">
          You are not currently assigned to any storefront. Apply to open a shop in Seller Studio or
          accept a staff invitation from your Account page.
        </Card>
      </div>
    );
  }

  function toggleCapability(cap: ShopCapability) {
    setSelectedCaps((prev) =>
      prev.includes(cap) ? prev.filter((item) => item !== cap) : [...prev, cap],
    );
  }

  async function handleInvite(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    setErrorMsg(null);
    setLastInviteToken(null);
    try {
      const targetRoleId = inviteRoleId || rolesQuery.data?.roles[0]?.id || "";
      const res = await apiRequest<{ inviteToken: string }>(
        `/api/v1/shops/${selectedShopId}/staff/invitations`,
        {
          method: "POST",
          body: JSON.stringify({ email: inviteEmail, roleId: targetRoleId }),
        },
      );
      setLastInviteToken(res.inviteToken);
      setInviteEmail("");
      setFeedback("Invitation created.");
      await staffQuery.refetch();
      await auditQuery.refetch();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to invite staff");
    }
  }

  async function handleCreateRole(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    setErrorMsg(null);
    try {
      const parsedRefundInr = Math.max(0, Number(maxRefundInr) || 0);
      await apiRequest(`/api/v1/shops/${selectedShopId}/roles`, {
        method: "POST",
        body: JSON.stringify({
          key: roleKey,
          name: roleName,
          capabilities: selectedCaps,
          maxRefundLimitMinor: Math.round(parsedRefundInr * 100),
        }),
      });
      setRoleKey("");
      setRoleName("");
      setMaxRefundInr("0");
      setFeedback("Custom role created.");
      await rolesQuery.refetch();
      await auditQuery.refetch();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to create role");
    }
  }

  async function handleTransferOwnership(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    setErrorMsg(null);
    if (!transferTargetMembershipId || !confirmTransfer) {
      setErrorMsg("Select an eligible team member and confirm ownership transfer.");
      return;
    }
    try {
      await apiRequest(`/api/v1/shops/${selectedShopId}/transfer-ownership`, {
        method: "POST",
        body: JSON.stringify({ targetMembershipId: transferTargetMembershipId }),
      });
      setConfirmTransfer(false);
      setTransferTargetMembershipId("");
      setFeedback("Shop ownership transferred and audited cleanly.");
      await Promise.all([staffQuery.refetch(), auditQuery.refetch(), refetch()]);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Ownership transfer failed");
    }
  }

  async function handleRevokeMember(membershipId: string) {
    setFeedback(null);
    setErrorMsg(null);
    try {
      await apiRequest(`/api/v1/shops/${selectedShopId}/staff/${membershipId}`, {
        method: "DELETE",
      });
      setFeedback("Staff access revoked immediately.");
      await staffQuery.refetch();
      await auditQuery.refetch();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to revoke member");
    }
  }

  async function handleChangeMemberRole(membershipId: string, roleId: string) {
    setFeedback(null);
    setErrorMsg(null);
    try {
      await apiRequest(`/api/v1/shops/${selectedShopId}/staff/${membershipId}`, {
        method: "PATCH",
        body: JSON.stringify({ roleId }),
      });
      setFeedback("Staff role updated and audited.");
      await Promise.all([staffQuery.refetch(), auditQuery.refetch()]);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to change role");
    }
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-10 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <Badge tone="brand">Shop-Scoped RBAC</Badge>
          <h1 className="mt-1 text-2xl font-semibold text-[#163A32]">Staff &amp; Custom Roles</h1>
        </div>
        <select
          aria-label="Select shop"
          value={selectedShopId}
          onChange={(e) => setSelectedShopId(e.target.value)}
          className="min-h-11 rounded-lg border border-[#D4CBB9] bg-white px-3 text-sm"
        >
          {identity.memberships.map((m) => (
            <option key={m.shop.id} value={m.shop.id}>
              {m.shop.name} ({m.role.name})
            </option>
          ))}
        </select>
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
      {lastInviteToken ? (
        <Card className="bg-[#FAF7F2] p-4 text-xs break-all">
          <p className="font-semibold text-[#1B2420]">One-time invite token (demo share):</p>
          <code>{lastInviteToken}</code>
        </Card>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="space-y-4 p-6">
          <h2 className="text-lg font-semibold text-[#1B2420]">Active Team Members</h2>
          <div className="space-y-2">
            {(staffQuery.data?.members ?? []).map((member) => (
              <div
                key={member.id}
                className="flex items-center justify-between gap-3 rounded-lg border border-[#E3DACB] p-3 text-sm"
              >
                <div>
                  <p className="font-medium text-[#1B2420]">{member.user.name}</p>
                  <p className="text-xs text-[#526059]">
                    {member.user.email} • {member.role.name}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {member.role.key !== "OWNER" ? (
                    <select
                      aria-label={`Change role for ${member.user.email}`}
                      value={member.role.id}
                      onChange={(e) => handleChangeMemberRole(member.id, e.target.value)}
                      className="min-h-9 rounded-lg border border-[#D4CBB9] bg-white px-2 text-xs"
                    >
                      {(rolesQuery.data?.roles ?? []).map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.name}
                        </option>
                      ))}
                    </select>
                  ) : null}
                  <Button variant="secondary" size="sm" onClick={() => handleRevokeMember(member.id)}>
                    Revoke
                  </Button>
                </div>
              </div>
            ))}
          </div>

          <form onSubmit={handleInvite} className="space-y-3 border-t border-[#E3DACB] pt-4">
            <h3 className="text-sm font-semibold text-[#1B2420]">Invite Staff Member</h3>
            <FormField
              id="invite-email"
              label="Staff email"
              type="email"
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
            />
            <div className="space-y-1">
              <label htmlFor="invite-role" className="block text-sm font-medium text-[#1B2420]">
                Role
              </label>
              <select
                id="invite-role"
                value={inviteRoleId}
                onChange={(e) => setInviteRoleId(e.target.value)}
                className="min-h-11 w-full rounded-lg border border-[#D4CBB9] bg-white px-3 text-sm"
              >
                {(rolesQuery.data?.roles ?? []).map((role) => (
                  <option key={role.id} value={role.id}>
                    {role.name} ({role.capabilities.length} capabilities)
                  </option>
                ))}
              </select>
            </div>
            <Button type="submit">Create invitation</Button>
          </form>
        </Card>

        <Card className="space-y-4 p-6">
          <h2 className="text-lg font-semibold text-[#1B2420]">Create Custom Role</h2>
          <form onSubmit={handleCreateRole} className="space-y-3">
            <FormField
              id="role-key"
              label="Role slug key"
              value={roleKey}
              onChange={(e) => setRoleKey(e.target.value)}
              placeholder="packing-lead"
            />
            <FormField
              id="role-name"
              label="Role display name"
              value={roleName}
              onChange={(e) => setRoleName(e.target.value)}
              placeholder="Packing Lead"
            />
            <FormField
              id="role-max-refund"
              label="Max refund approval cap (INR)"
              type="number"
              value={maxRefundInr}
              onChange={(e) => setMaxRefundInr(e.target.value)}
            />
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium text-[#1B2420]">Capabilities</legend>
              <div className="grid max-h-48 grid-cols-1 gap-1.5 overflow-y-auto rounded-lg border border-[#E3DACB] p-3 sm:grid-cols-2">
                {SHOP_CAPABILITIES.map((cap) => (
                  <label key={cap} className="flex items-center gap-2 text-xs text-[#1B2420]">
                    <input
                      type="checkbox"
                      checked={selectedCaps.includes(cap)}
                      onChange={() => toggleCapability(cap)}
                    />
                    <span>{cap}</span>
                  </label>
                ))}
              </div>
            </fieldset>
            <Button type="submit">Save custom role</Button>
          </form>

          <div className="space-y-2 border-t border-[#E3DACB] pt-4">
            <h3 className="text-sm font-semibold text-[#1B2420]">Recent Shop Audit Events</h3>
            {(auditQuery.data?.entries ?? []).slice(0, 6).map((entry) => (
              <div key={entry.id} className="text-xs text-[#526059]">
                <span className="font-medium text-[#1B2420]">{entry.action}</span> —{" "}
                {entry.actorUser?.email || "system"} ({new Date(entry.createdAt).toLocaleString()})
              </div>
            ))}
          </div>

          {identity.memberships.find((m) => m.shop.id === selectedShopId)?.role.key === "OWNER" ? (
            <form onSubmit={handleTransferOwnership} className="space-y-3 border-t border-[#E3DACB] pt-4">
              <h3 className="text-sm font-semibold text-[#163A32]">
                Transfer Storefront Ownership (MFA Required)
              </h3>
              <p className="text-xs text-[#526059]">
                Transfers primary ownership to another active member with TOTP MFA enabled and
                re-assigns your membership to Manager.
              </p>
              <select
                aria-label="New shop owner"
                value={transferTargetMembershipId}
                onChange={(e) => setTransferTargetMembershipId(e.target.value)}
                className="min-h-11 w-full rounded-lg border border-[#D4CBB9] bg-white px-3 text-sm"
              >
                <option value="">Select eligible active member...</option>
                {(staffQuery.data?.members ?? [])
                  .filter((m) => m.user.id !== identity.user.id)
                  .map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.user.email} ({m.role.name}
                      {m.user.twoFactorEnabled ? " • MFA active" : " • MFA missing"})
                    </option>
                  ))}
              </select>
              <label className="flex items-center gap-2 text-xs text-[#47544D]">
                <input
                  type="checkbox"
                  checked={confirmTransfer}
                  onChange={(e) => setConfirmTransfer(e.target.checked)}
                />
                <span>I confirm transferring owner control of this storefront</span>
              </label>
              <Button type="submit" size="sm" variant="danger">
                Transfer Ownership
              </Button>
            </form>
          ) : null}
        </Card>
      </div>
    </div>
  );
}
