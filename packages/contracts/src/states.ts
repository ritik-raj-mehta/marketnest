export const SELLER_APPLICATION_TRANSITIONS = {
  DRAFT: ["SUBMITTED"],
  SUBMITTED: ["UNDER_REVIEW", "APPROVED", "REJECTED"],
  UNDER_REVIEW: ["APPROVED", "REJECTED"],
  APPROVED: [],
  REJECTED: ["SUBMITTED"],
} as const satisfies Record<string, readonly string[]>;

export const SHOP_STATUS_TRANSITIONS = {
  PENDING_ONBOARDING: ["ACTIVE", "SUSPENDED"],
  ACTIVE: ["SUSPENDED", "RESTRICTED_EXPIRED_PLAN"],
  RESTRICTED_EXPIRED_PLAN: ["ACTIVE", "SUSPENDED"],
  SUSPENDED: ["ACTIVE"],
} as const satisfies Record<string, readonly string[]>;

export const RESERVATION_TRANSITIONS = {
  ACTIVE: ["COMMITTED", "EXPIRED", "RELEASED"],
  COMMITTED: [],
  EXPIRED: [],
  RELEASED: [],
} as const satisfies Record<string, readonly string[]>;

export const PARENT_ORDER_PAYMENT_TRANSITIONS = {
  AWAITING_PAYMENT: [
    "PAID",
    "PAYMENT_FAILED",
    "CANCELED",
    "PAYMENT_EXCEPTION_REFUND_PENDING",
  ],
  PAYMENT_FAILED: ["AWAITING_PAYMENT", "CANCELED"],
  PAID: ["PARTIALLY_REFUNDED", "REFUNDED"],
  PARTIALLY_REFUNDED: ["PARTIALLY_REFUNDED", "REFUNDED"],
  PAYMENT_EXCEPTION_REFUND_PENDING: ["REFUNDED"],
  REFUNDED: [],
  CANCELED: [],
} as const satisfies Record<string, readonly string[]>;

export const SELLER_ORDER_FULFILMENT_TRANSITIONS = {
  PENDING_PAYMENT: ["PENDING_FULFILMENT", "CANCELED"],
  PENDING_FULFILMENT: ["PACKED", "CANCELED"],
  PACKED: ["SHIPPED", "CANCELED"],
  SHIPPED: ["DELIVERED"],
  DELIVERED: [],
  CANCELED: [],
} as const satisfies Record<string, readonly string[]>;

export const REFUND_TRANSITIONS = {
  REQUESTED: ["PENDING", "SUCCEEDED", "FAILED"],
  PENDING: ["SUCCEEDED", "FAILED"],
  SUCCEEDED: [],
  FAILED: ["PENDING"],
} as const satisfies Record<string, readonly string[]>;

export const RETURN_TRANSITIONS = {
  REQUESTED: ["APPROVED", "REJECTED"],
  APPROVED: ["RECEIVED", "REFUNDED"],
  RECEIVED: ["REFUNDED"],
  REJECTED: [],
  REFUNDED: [],
} as const satisfies Record<string, readonly string[]>;

export const JOB_TRANSITIONS = {
  QUEUED: ["PROCESSING"],
  PROCESSING: ["SUCCEEDED", "FAILED_RETRY", "DEAD_LETTER"],
  FAILED_RETRY: ["PROCESSING", "DEAD_LETTER"],
  SUCCEEDED: [],
  DEAD_LETTER: ["QUEUED"],
} as const satisfies Record<string, readonly string[]>;

export function canTransition<TMap extends Record<string, readonly string[]>>(
  map: TMap,
  from: keyof TMap & string,
  to: keyof TMap & string,
): boolean {
  const allowed = map[from];
  return Array.isArray(allowed) && allowed.includes(to);
}

export function assertValidTransition<TMap extends Record<string, readonly string[]>>(
  entity: string,
  map: TMap,
  from: keyof TMap & string,
  to: keyof TMap & string,
): void {
  if (!canTransition(map, from, to)) {
    throw new Error(`Invalid ${entity} state transition from "${from}" to "${to}"`);
  }
}
