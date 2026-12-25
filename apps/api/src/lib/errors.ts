import type { ErrorCode } from "@marketnest/contracts";

const STATUS_BY_CODE: Record<ErrorCode, number> = {
  VALIDATION_ERROR: 400,
  UNAUTHORIZED: 401,
  MFA_REQUIRED: 403,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  RATE_LIMITED: 429,
  CSRF_INVALID: 403,
  ORIGIN_FORBIDDEN: 403,
  INSUFFICIENT_STOCK: 409,
  RESERVATION_EXPIRED: 409,
  SUBSCRIPTION_RESTRICTED: 403,
  PAYMENT_VERIFICATION_FAILED: 400,
  SERVICE_UNAVAILABLE: 503,
  INTERNAL_ERROR: 500,
};

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly statusCode: number;
  readonly details?: unknown;

  constructor(code: ErrorCode, message: string, details?: unknown, statusCodeOverride?: number) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.statusCode = statusCodeOverride ?? STATUS_BY_CODE[code];
    this.details = details;
  }
}
