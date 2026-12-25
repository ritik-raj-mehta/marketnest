export const SHOP_CAPABILITIES = [
  "products.read",
  "products.create",
  "products.update",
  "products.archive",
  "inventory.read",
  "inventory.adjust",
  "orders.read",
  "orders.fulfil",
  "returns.review",
  "refunds.request",
  "refunds.approve",
  "reports.read",
  "staff.invite",
  "staff.manage",
  "billing.manage",
  "shop.settings.manage",
] as const;

export type ShopCapability = (typeof SHOP_CAPABILITIES)[number];

export const PLATFORM_ROLES = ["USER", "MODERATOR", "SUPPORT", "SUPER_ADMIN"] as const;
export type PlatformRole = (typeof PLATFORM_ROLES)[number];

export type SystemRoleKey =
  | "OWNER"
  | "MANAGER"
  | "CATALOG_EDITOR"
  | "FULFILMENT_STAFF"
  | "FINANCE_VIEWER";

export interface DefaultShopRoleDefinition {
  key: SystemRoleKey;
  name: string;
  description: string;
  capabilities: readonly ShopCapability[];
  maxRefundLimitMinor: number | null;
}

export const DEFAULT_SHOP_ROLES: Record<SystemRoleKey, DefaultShopRoleDefinition> = {
  OWNER: {
    key: "OWNER",
    name: "Shop Owner",
    description: "Full storefront authority including billing, staff, and ownership transfer.",
    capabilities: [...SHOP_CAPABILITIES],
    maxRefundLimitMinor: null,
  },
  MANAGER: {
    key: "MANAGER",
    name: "Operations Manager",
    description: "Manages catalogue, inventory, orders, refunds, reports, and staff invitations.",
    capabilities: [
      "products.read",
      "products.create",
      "products.update",
      "products.archive",
      "inventory.read",
      "inventory.adjust",
      "orders.read",
      "orders.fulfil",
      "returns.review",
      "refunds.request",
      "refunds.approve",
      "reports.read",
      "staff.invite",
    ],
    maxRefundLimitMinor: 500_000, // ₹5,000.00 default manager cap
  },
  CATALOG_EDITOR: {
    key: "CATALOG_EDITOR",
    name: "Catalogue Editor",
    description: "Creates, edits, and archives products and inspects stock.",
    capabilities: [
      "products.read",
      "products.create",
      "products.update",
      "products.archive",
      "inventory.read",
    ],
    maxRefundLimitMinor: 0,
  },
  FULFILMENT_STAFF: {
    key: "FULFILMENT_STAFF",
    name: "Fulfilment Staff",
    description: "Handles shipments, stock adjustments, return reviews, and refund requests.",
    capabilities: [
      "products.read",
      "inventory.read",
      "inventory.adjust",
      "orders.read",
      "orders.fulfil",
      "returns.review",
      "refunds.request",
    ],
    maxRefundLimitMinor: 0,
  },
  FINANCE_VIEWER: {
    key: "FINANCE_VIEWER",
    name: "Finance Viewer",
    description: "Read-only access to order records, commission entries, and settlement reports.",
    capabilities: ["orders.read", "reports.read"],
    maxRefundLimitMinor: 0,
  },
};

export function hasCapability(
  actorCapabilities: ReadonlySet<string> | readonly string[],
  required: ShopCapability,
): boolean {
  if (Array.isArray(actorCapabilities)) {
    return actorCapabilities.includes(required);
  }
  return (actorCapabilities as ReadonlySet<string>).has(required);
}

export function hasAllCapabilities(
  actorCapabilities: ReadonlySet<string> | readonly string[],
  required: readonly ShopCapability[],
): boolean {
  const set = Array.isArray(actorCapabilities)
    ? new Set(actorCapabilities)
    : (actorCapabilities as ReadonlySet<string>);
  return required.every((cap) => set.has(cap));
}

export interface DelegationCheckInput {
  actorCapabilities: readonly string[];
  actorIsOwner: boolean;
  actorMaxRefundLimitMinor: number | null;
  targetCapabilities: readonly string[];
  targetMaxRefundLimitMinor: number | null;
  targetIsOwnerRole?: boolean;
}

/**
 * Enforces anti-escalation: actors cannot create, edit, or assign roles
 * containing permissions or refund limits exceeding their own delegation authority.
 */
export function canDelegateRole(input: DelegationCheckInput): { allowed: boolean; reason?: string } {
  if (input.targetIsOwnerRole && !input.actorIsOwner) {
    return { allowed: false, reason: "Only a shop owner can assign or modify the OWNER role" };
  }

  const actorCaps = new Set(input.actorCapabilities);
  for (const cap of input.targetCapabilities) {
    if (!actorCaps.has(cap)) {
      return {
        allowed: false,
        reason: `Cannot grant capability "${cap}" without possessing it`,
      };
    }
  }

  if (input.actorMaxRefundLimitMinor !== null) {
    if (input.targetMaxRefundLimitMinor === null) {
      return {
        allowed: false,
        reason: "Cannot grant unlimited refund authority when actor has a capped refund limit",
      };
    }
    if (input.targetMaxRefundLimitMinor > input.actorMaxRefundLimitMinor) {
      return {
        allowed: false,
        reason: "Cannot grant a higher refund limit than the actor possesses",
      };
    }
  }

  return { allowed: true };
}

export type SubscriptionEntitlementStatus =
  | "TRIAL"
  | "INCOMPLETE"
  | "ACTIVE"
  | "PAST_DUE"
  | "GRACE"
  | "EXPIRED"
  | "CANCELED";

export function isNewSellingAllowedForSubscription(
  status: SubscriptionEntitlementStatus,
  currentPeriodEnd: Date,
  graceEndsAt: Date | null,
  now: Date = new Date(),
): boolean {
  if (status === "ACTIVE" || status === "TRIAL") {
    return now.getTime() <= currentPeriodEnd.getTime() || (graceEndsAt !== null && now.getTime() <= graceEndsAt.getTime());
  }
  if (status === "GRACE") {
    return graceEndsAt !== null && now.getTime() <= graceEndsAt.getTime();
  }
  return false;
}

export type PlatformCapability =
  | "shops.review"
  | "shops.suspend"
  | "listings.moderate"
  | "plans.manage"
  | "reports.platform"
  | "disputes.manage"
  | "payments.diagnostics"
  | "audit.read";

const PLATFORM_ROLE_MATRIX: Record<PlatformRole, readonly PlatformCapability[]> = {
  USER: [],
  MODERATOR: ["shops.review", "shops.suspend", "listings.moderate", "audit.read"],
  SUPPORT: ["disputes.manage", "payments.diagnostics", "audit.read"],
  SUPER_ADMIN: [
    "shops.review",
    "shops.suspend",
    "listings.moderate",
    "plans.manage",
    "reports.platform",
    "disputes.manage",
    "payments.diagnostics",
    "audit.read",
  ],
};

export function hasPlatformCapability(role: PlatformRole, capability: PlatformCapability): boolean {
  return PLATFORM_ROLE_MATRIX[role].includes(capability);
}
