import type { PlatformCapability, PlatformRole } from "@marketnest/contracts";
import { hasPlatformCapability } from "@marketnest/contracts";
import type { PrismaClient } from "@prisma/client";
import { fromNodeHeaders } from "better-auth/node";
import type { NextFunction, Request, Response } from "express";
import type { MarketNestAuth } from "../lib/auth.js";
import { AppError } from "../lib/errors.js";

export interface AuthenticatedUser {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  twoFactorEnabled: boolean;
  platformRole: PlatformRole;
}

export interface AuthenticatedSession {
  id: string;
  userId: string;
  expiresAt: Date;
}

export interface RequestAuthContext {
  user: AuthenticatedUser;
  session: AuthenticatedSession;
}

declare global {
  namespace Express {
    interface Request {
      auth: RequestAuthContext | null;
    }
  }
}

export function attachSessionMiddleware(auth: MarketNestAuth, prisma: PrismaClient) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    req.auth = null;
    try {
      const sessionResult = await auth.api.getSession({
        headers: fromNodeHeaders(req.headers),
      });

      if (!sessionResult?.session || !sessionResult.user) {
        return next();
      }

      const freshUser = await prisma.user.findUnique({
        where: { id: sessionResult.user.id },
        select: {
          id: true,
          name: true,
          email: true,
          emailVerified: true,
          twoFactorEnabled: true,
          platformRole: true,
        },
      });

      if (!freshUser) {
        return next();
      }

      req.auth = {
        user: {
          id: freshUser.id,
          name: freshUser.name,
          email: freshUser.email,
          emailVerified: freshUser.emailVerified,
          twoFactorEnabled: freshUser.twoFactorEnabled,
          platformRole: freshUser.platformRole,
        },
        session: {
          id: sessionResult.session.id,
          userId: sessionResult.session.userId,
          expiresAt: new Date(sessionResult.session.expiresAt),
        },
      };
      next();
    } catch (err) {
      next(err);
    }
  };
}

export function requireAuth(req: Request, _res: Response, next: NextFunction): void {
  if (!req.auth) {
    return next(new AppError("UNAUTHORIZED", "Authentication required"));
  }
  next();
}

export function requireMfaEnabled(req: Request, _res: Response, next: NextFunction): void {
  if (!req.auth) {
    return next(new AppError("UNAUTHORIZED", "Authentication required"));
  }
  if (!req.auth.user.twoFactorEnabled) {
    return next(
      new AppError(
        "MFA_REQUIRED",
        "Two-factor authentication (TOTP) must be enabled for this privileged operation",
      ),
    );
  }
  next();
}

export function requirePlatformCapability(capability: PlatformCapability) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.auth) {
      return next(new AppError("UNAUTHORIZED", "Authentication required"));
    }
    if (!req.auth.user.twoFactorEnabled) {
      return next(
        new AppError(
          "MFA_REQUIRED",
          "Platform administration requires two-factor authentication",
        ),
      );
    }
    if (!hasPlatformCapability(req.auth.user.platformRole, capability)) {
      return next(new AppError("FORBIDDEN", "Insufficient platform administration permissions"));
    }
    next();
  };
}
