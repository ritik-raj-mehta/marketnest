import type { NextFunction, Request, Response } from "express";
import { ZodError } from "zod";
import type { AppConfig } from "../config/env.js";
import { AppError } from "../lib/errors.js";
import type { Logger } from "../lib/logger.js";

export function createErrorHandler(config: AppConfig, logger: Logger) {
  return (err: unknown, req: Request, res: Response, _next: NextFunction): void => {
    const requestId = req.requestId;

    if (err instanceof AppError) {
      logger.warn("Handled application error", {
        requestId,
        code: err.code,
        statusCode: err.statusCode,
        path: req.path,
        method: req.method,
      });

      res.status(err.statusCode).json({
        error: {
          code: err.code,
          message: err.message,
          requestId,
          ...(config.NODE_ENV !== "production" && err.details ? { details: err.details } : {}),
        },
      });
      return;
    }

    if (err instanceof ZodError) {
      res.status(400).json({
        error: {
          code: "VALIDATION_ERROR",
          message: "Input validation failed",
          requestId,
          details: err.issues.map((i) => ({
            path: i.path.join("."),
            message: i.message,
          })),
        },
      });
      return;
    }

    const bodyParseErr = err as { type?: string; status?: number };
    if (bodyParseErr?.type === "entity.too.large") {
      res.status(413).json({
        error: {
          code: "VALIDATION_ERROR",
          message: "Request body exceeds allowed size limit",
          requestId,
        },
      });
      return;
    }

    logger.error("Unhandled server error", {
      requestId,
      path: req.path,
      method: req.method,
      error: err,
    });

    res.status(500).json({
      error: {
        code: "INTERNAL_ERROR",
        message: "An unexpected server error occurred",
        requestId,
      },
    });
  };
}
