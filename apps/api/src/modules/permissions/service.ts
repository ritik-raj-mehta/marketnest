import {
  DEFAULT_SHOP_ROLES,
  hasCapability,
  SHOP_CAPABILITIES,
  type ShopCapability,
} from "@marketnest/contracts";
import type { Prisma, PrismaClient } from "@prisma/client";
import type { NextFunction, Request, Response } from "express";
import { AppError } from "../../lib/errors.js";

type DbClient = PrismaClient | Prisma.TransactionClient;

const CAPABILITY_CATEGORY_MAP: Record<ShopCapability, string> = {
  "products.read": "catalog",
  "products.create": "catalog",
  "products.update": "catalog",
  "products.archive": "catalog",
  "inventory.read": "inventory",
  "inventory.adjust": "inventory",
  "orders.read": "orders",
  "orders.fulfil": "orders",
  "returns.review": "returns",
  "refunds.request": "refunds",
  "refunds.approve": "refunds",
  "reports.read": "reports",
  "staff.invite": "staff",
  "staff.manage": "staff",
  "billing.manage": "billing",
  "shop.settings.manage": "settings",
};

export interface ShopAccessContext {
  shop: {
    id: string;
    slug: string;
    name: string;
    status: string;
    ownerId: string;
  };
  membership: {
    id: string;
    userId: string;
    shopId: string;
    status: string;
  };
  role: {
    id: string;
    key: string;
    name: string;
    isSystem: boolean;
    maxRefundLimitMinor: number | null;
  };
  isOwner: boolean;
  capabilities: Set<string>;
}

declare global {
  namespace Express {
    interface Request {
      shopAccess?: ShopAccessContext;
    }
  }
}

export async function ensureCanonicalPermissions(db: DbClient): Promise<Map<string, string>> {
  const idByCode = new Map<string, string>();
  for (const code of SHOP_CAPABILITIES) {
    const perm = await db.permission.upsert({
      where: { code },
      create: {
        code,
        category: CAPABILITY_CATEGORY_MAP[code],
        description: `Shop capability: ${code}`,
      },
      update: {},
      select: { id: true, code: true },
    });
    idByCode.set(perm.code, perm.id);
  }
  return idByCode;
}

export async function provisionDefaultRolesForShop(
  tx: Prisma.TransactionClient,
  shopId: string,
): Promise<Record<string, string>> {
  const permIds = await ensureCanonicalPermissions(tx);
  const roleIdsByKey: Record<string, string> = {};

  for (const def of Object.values(DEFAULT_SHOP_ROLES)) {
    const role = await tx.role.create({
      data: {
        shopId,
        key: def.key,
        name: def.name,
        description: def.description,
        isSystem: true,
        maxRefundLimitMinor: def.maxRefundLimitMinor,
      },
    });
    roleIdsByKey[def.key] = role.id;

    await tx.rolePermission.createMany({
      data: def.capabilities.map((cap) => ({
        roleId: role.id,
        permissionId: permIds.get(cap)!,
      })),
    });
  }

  return roleIdsByKey;
}

export async function resolveShopAccess(
  db: DbClient,
  userId: string,
  shopId: string,
): Promise<ShopAccessContext | null> {
  const membership = await db.membership.findUnique({
    where: {
      shopId_userId: { shopId, userId },
    },
    include: {
      shop: {
        select: {
          id: true,
          slug: true,
          name: true,
          status: true,
          ownerId: true,
        },
      },
      role: {
        include: {
          permissions: {
            include: {
              permission: { select: { code: true } },
            },
          },
        },
      },
    },
  });

  if (!membership || membership.status !== "ACTIVE") {
    return null;
  }

  const capabilities = new Set(membership.role.permissions.map((rp) => rp.permission.code));
  const isOwner = membership.role.isSystem && membership.role.key === "OWNER";

  return {
    shop: membership.shop,
    membership: {
      id: membership.id,
      userId: membership.userId,
      shopId: membership.shopId,
      status: membership.status,
    },
    role: {
      id: membership.role.id,
      key: membership.role.key,
      name: membership.role.name,
      isSystem: membership.role.isSystem,
      maxRefundLimitMinor: membership.role.maxRefundLimitMinor,
    },
    isOwner,
    capabilities,
  };
}

const OWNER_OR_MFA_SENSITIVE_CAPABILITIES = new Set<ShopCapability>([
  "staff.manage",
  "billing.manage",
  "shop.settings.manage",
  "refunds.approve",
]);

export function requireShopCapability(
  prisma: PrismaClient,
  required: ShopCapability | readonly ShopCapability[],
  options: { requireAny?: boolean; requireMfa?: boolean } = {},
) {
  const requiredList = Array.isArray(required) ? required : [required];

  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    if (!req.auth) {
      return next(new AppError("UNAUTHORIZED", "Authentication required"));
    }

    const shopId = String(req.params.shopId || "");
    if (!shopId) {
      return next(new AppError("VALIDATION_ERROR", "Missing shopId parameter"));
    }

    try {
      const access = await resolveShopAccess(prisma, req.auth.user.id, shopId);
      if (!access) {
        return next(new AppError("FORBIDDEN", "Access to this shop is denied"));
      }

      const allowed = options.requireAny
        ? requiredList.some((cap) => hasCapability(access.capabilities, cap))
        : requiredList.every((cap) => hasCapability(access.capabilities, cap));

      if (!allowed) {
        return next(new AppError("FORBIDDEN", "Insufficient shop permissions"));
      }

      const needsMfa =
        options.requireMfa ||
        access.isOwner ||
        requiredList.some((cap) => OWNER_OR_MFA_SENSITIVE_CAPABILITIES.has(cap));

      if (needsMfa && !req.auth.user.twoFactorEnabled) {
        return next(
          new AppError(
            "MFA_REQUIRED",
            "Two-factor authentication (TOTP) must be enabled for owner or privileged shop actions",
          ),
        );
      }

      req.shopAccess = access;
      next();
    } catch (err) {
      next(err);
    }
  };
}
