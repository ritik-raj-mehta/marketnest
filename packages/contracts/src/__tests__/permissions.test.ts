import { describe, expect, it } from "vitest";
import {
  canDelegateRole,
  DEFAULT_SHOP_ROLES,
  hasPlatformCapability,
  isNewSellingAllowedForSubscription,
} from "../permissions.js";

describe("permissions & subscription entitlements", () => {
  it("prevents delegating capabilities the actor does not hold", () => {
    const manager = DEFAULT_SHOP_ROLES.MANAGER;
    const escalation = canDelegateRole({
      actorCapabilities: manager.capabilities,
      actorIsOwner: false,
      actorMaxRefundLimitMinor: manager.maxRefundLimitMinor,
      targetCapabilities: ["billing.manage"],
      targetMaxRefundLimitMinor: 0,
    });
    expect(escalation.allowed).toBe(false);
  });

  it("prevents granting higher refund limits or owner role from non-owner", () => {
    const manager = DEFAULT_SHOP_ROLES.MANAGER;
    expect(
      canDelegateRole({
        actorCapabilities: manager.capabilities,
        actorIsOwner: false,
        actorMaxRefundLimitMinor: 500_000,
        targetCapabilities: ["refunds.approve"],
        targetMaxRefundLimitMinor: 900_000,
      }).allowed,
    ).toBe(false);

    expect(
      canDelegateRole({
        actorCapabilities: DEFAULT_SHOP_ROLES.OWNER.capabilities,
        actorIsOwner: false,
        actorMaxRefundLimitMinor: null,
        targetCapabilities: ["orders.read"],
        targetMaxRefundLimitMinor: 0,
        targetIsOwnerRole: true,
      }).allowed,
    ).toBe(false);
  });

  it("separates platform moderator, support, and super-admin powers", () => {
    expect(hasPlatformCapability("MODERATOR", "listings.moderate")).toBe(true);
    expect(hasPlatformCapability("MODERATOR", "plans.manage")).toBe(false);
    expect(hasPlatformCapability("SUPPORT", "disputes.manage")).toBe(true);
    expect(hasPlatformCapability("SUPPORT", "shops.suspend")).toBe(false);
    expect(hasPlatformCapability("USER", "audit.read")).toBe(false);
  });

  it("evaluates subscription selling entitlement vs expired states", () => {
    const now = new Date("2026-12-25T10:00:00Z");
    const future = new Date("2026-12-31T10:00:00Z");
    const past = new Date("2026-12-20T10:00:00Z");

    expect(isNewSellingAllowedForSubscription("ACTIVE", future, null, now)).toBe(true);
    expect(isNewSellingAllowedForSubscription("GRACE", past, future, now)).toBe(true);
    expect(isNewSellingAllowedForSubscription("EXPIRED", past, past, now)).toBe(false);
    expect(isNewSellingAllowedForSubscription("CANCELED", future, future, now)).toBe(false);
  });
});
