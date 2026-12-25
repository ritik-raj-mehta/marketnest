import {
  isNewSellingAllowedForSubscription,
  type SubscriptionEntitlementStatus,
} from "@marketnest/contracts";
import type { Prisma, PrismaClient } from "@prisma/client";
import { AppError } from "../../lib/errors.js";

type DbClient = PrismaClient | Prisma.TransactionClient;

export const DEFAULT_PLANS = [
  {
    code: "starter-free",
    name: "Starter Demo",
    description: "Free demo plan for new independent makers (up to 10 products, 3 staff).",
    monthlyPriceMinor: 0,
    currency: "INR",
    maxActiveProducts: 10,
    maxStaffSeats: 3,
    commissionBps: 800,
    isActive: true,
  },
  {
    code: "artisan-growth",
    name: "Artisan Growth",
    description: "Expanded storefront plan (up to 50 products, 8 staff, 5% simulated fee).",
    monthlyPriceMinor: 99_900,
    currency: "INR",
    maxActiveProducts: 50,
    maxStaffSeats: 8,
    commissionBps: 500,
    isActive: true,
  },
  {
    code: "studio-scale",
    name: "Studio Scale",
    description: "High-volume studio plan (up to 250 products, 20 staff, 3.5% simulated fee).",
    monthlyPriceMinor: 249_900,
    currency: "INR",
    maxActiveProducts: 250,
    maxStaffSeats: 20,
    commissionBps: 350,
    isActive: true,
  },
] as const;

export async function ensureDefaultPlans(db: DbClient): Promise<void> {
  for (const plan of DEFAULT_PLANS) {
    await db.plan.upsert({
      where: { code: plan.code },
      create: plan,
      update: {},
    });
  }
}

export async function getEffectiveShopSubscription(db: DbClient, shopId: string) {
  const sub = await db.subscription.findFirst({
    where: { shopId },
    include: { plan: true },
    orderBy: { createdAt: "desc" },
  });

  if (!sub) {
    return {
      subscription: null,
      sellingAllowed: false,
      reason: "No active subscription plan selected for this shop",
    };
  }

  const sellingAllowed = isNewSellingAllowedForSubscription(
    sub.status as SubscriptionEntitlementStatus,
    sub.currentPeriodEnd,
    sub.graceEndsAt,
  );

  return {
    subscription: sub,
    sellingAllowed,
    reason: sellingAllowed
      ? null
      : `Subscription status "${sub.status}" restricts new selling until renewed (existing order fulfilment & refunds remain enabled)`,
  };
}

export async function assertShopSellingAllowed(db: DbClient, shopId: string) {
  const shop = await db.shop.findUnique({
    where: { id: shopId },
    select: { id: true, status: true },
  });
  if (!shop) {
    throw new AppError("NOT_FOUND", "Shop not found");
  }
  if (shop.status === "SUSPENDED") {
    throw new AppError("FORBIDDEN", "Shop is suspended by platform moderation");
  }

  const subState = await getEffectiveShopSubscription(db, shopId);
  if (!subState.sellingAllowed || shop.status === "RESTRICTED_EXPIRED_PLAN" || shop.status === "PENDING_ONBOARDING") {
    throw new AppError(
      "SUBSCRIPTION_RESTRICTED",
      subState.reason || "Shop subscription is inactive or expired; new listings and checkout are restricted",
    );
  }
  return subState.subscription!;
}
