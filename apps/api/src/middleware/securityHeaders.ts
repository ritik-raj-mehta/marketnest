import type { NextFunction, Request, Response } from "express";
import helmet from "helmet";
import type { AppConfig } from "../config/env.js";

export function createSecurityHeadersMiddleware(config: AppConfig) {
  const helmetMiddleware = helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'none'"],
        frameAncestors: ["'none'"],
        baseUri: ["'none'"],
        formAction: ["'none'"],
      },
    },
    frameguard: { action: "deny" },
    referrerPolicy: { policy: "strict-origin-when-cross-origin" },
    crossOriginResourcePolicy: { policy: "same-site" },
    hsts:
      config.NODE_ENV === "production" && config.ENABLE_HSTS === "1"
        ? { maxAge: 31_536_000, includeSubDomains: false }
        : false,
  });

  return [
    helmetMiddleware,
    (req: Request, res: Response, next: NextFunction) => {
      if (!req.path.startsWith("/api/v1/public/")) {
        res.setHeader("Cache-Control", "private, no-store, max-age=0");
        res.setHeader("Pragma", "no-cache");
      }
      next();
    },
  ];
}
