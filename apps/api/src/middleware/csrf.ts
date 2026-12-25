import crypto from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import type { AppConfig } from "../config/env.js";
import { AppError } from "../lib/errors.js";

export const CSRF_COOKIE_NAME = "mn_csrf";
export const CSRF_HEADER_NAME = "x-csrf-token";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

function signCsrfNonce(nonce: string, secret: string): string {
  return crypto.createHmac("sha256", secret).update(nonce).digest("base64url");
}

export function issueCsrfToken(secret: string): string {
  const nonce = crypto.randomBytes(24).toString("base64url");
  const sig = signCsrfNonce(nonce, secret);
  return `${nonce}.${sig}`;
}

export function verifyCsrfTokenSignature(token: string, secret: string): boolean {
  const parts = token.split(".");
  if (parts.length !== 2) return false;
  const [nonce, sig] = parts;
  if (!nonce || !sig || nonce.length < 16) return false;
  const expected = signCsrfNonce(nonce, secret);
  const actualBuf = Buffer.from(sig, "utf8");
  const expectedBuf = Buffer.from(expected, "utf8");
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

export function setCsrfCookie(res: Response, token: string, config: AppConfig): void {
  res.cookie(CSRF_COOKIE_NAME, token, {
    httpOnly: false, // Read by same-origin client/BFF to echo in x-csrf-token header
    sameSite: "lax",
    secure: config.NODE_ENV === "production",
    path: "/",
    maxAge: 1000 * 60 * 60 * 12,
  });
}

function extractRequestOrigin(req: Request): string | null {
  const origin = req.header("origin");
  if (origin) {
    return origin;
  }
  const referer = req.header("referer");
  if (!referer) {
    return null;
  }
  try {
    return new URL(referer).origin;
  } catch {
    return "INVALID_REFERER";
  }
}

export function createOriginCheckMiddleware(config: AppConfig) {
  const allowedSet = new Set(config.ALLOWED_ORIGINS);

  return (req: Request, _res: Response, next: NextFunction): void => {
    if (SAFE_METHODS.has(req.method)) {
      return next();
    }
    const origin = extractRequestOrigin(req);
    if (origin !== null) {
      if (!allowedSet.has(origin)) {
        return next(new AppError("ORIGIN_FORBIDDEN", "Request origin is not permitted"));
      }
    } else if (config.NODE_ENV === "production") {
      return next(new AppError("ORIGIN_FORBIDDEN", "Origin header is required"));
    }
    next();
  };
}

export function createCsrfMiddleware(config: AppConfig) {
  const allowedSet = new Set(config.ALLOWED_ORIGINS);

  return (req: Request, _res: Response, next: NextFunction): void => {
    if (SAFE_METHODS.has(req.method)) {
      return next();
    }

    // Direct Razorpay webhook route uses raw-body HMAC signature verification, not cookies/CSRF.
    if (req.originalUrl.startsWith("/api/v1/webhooks/razorpay")) {
      return next();
    }

    // Better Auth manages its own trustedOrigins check under /api/auth/*
    if (req.originalUrl.startsWith("/api/auth/")) {
      const origin = extractRequestOrigin(req);
      if (origin && !allowedSet.has(origin)) {
        return next(new AppError("ORIGIN_FORBIDDEN", "Request origin is not permitted"));
      }
      return next();
    }

    const origin = extractRequestOrigin(req);
    if (origin !== null) {
      if (!allowedSet.has(origin)) {
        return next(new AppError("ORIGIN_FORBIDDEN", "Request origin is not permitted"));
      }
    } else if (config.NODE_ENV === "production") {
      return next(new AppError("ORIGIN_FORBIDDEN", "Origin header is required"));
    }

    const cookieToken = req.cookies?.[CSRF_COOKIE_NAME];
    const headerToken = req.header(CSRF_HEADER_NAME);

    if (
      typeof cookieToken !== "string" ||
      typeof headerToken !== "string" ||
      cookieToken !== headerToken ||
      !verifyCsrfTokenSignature(cookieToken, config.CSRF_SECRET)
    ) {
      return next(new AppError("CSRF_INVALID", "Invalid or missing CSRF verification token"));
    }

    next();
  };
}
