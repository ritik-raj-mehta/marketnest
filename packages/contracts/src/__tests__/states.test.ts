import { describe, expect, it } from "vitest";
import {
  assertValidTransition,
  canTransition,
  PARENT_ORDER_PAYMENT_TRANSITIONS,
  REFUND_TRANSITIONS,
  RESERVATION_TRANSITIONS,
  SELLER_ORDER_FULFILMENT_TRANSITIONS,
} from "../states.js";

describe("domain state transitions", () => {
  it("enforces valid payment and fulfilment lifecycle paths", () => {
    expect(canTransition(PARENT_ORDER_PAYMENT_TRANSITIONS, "AWAITING_PAYMENT", "PAID")).toBe(true);
    expect(canTransition(PARENT_ORDER_PAYMENT_TRANSITIONS, "PAID", "AWAITING_PAYMENT")).toBe(false);
    expect(() =>
      assertValidTransition("SellerOrder", SELLER_ORDER_FULFILMENT_TRANSITIONS, "PENDING_FULFILMENT", "DELIVERED"),
    ).toThrow();
    expect(canTransition(SELLER_ORDER_FULFILMENT_TRANSITIONS, "SHIPPED", "DELIVERED")).toBe(true);
  });

  it("locks terminal reservation and refund states cleanly", () => {
    expect(canTransition(RESERVATION_TRANSITIONS, "EXPIRED", "COMMITTED")).toBe(false);
    expect(canTransition(REFUND_TRANSITIONS, "SUCCEEDED", "FAILED")).toBe(false);
    expect(canTransition(REFUND_TRANSITIONS, "FAILED", "PENDING")).toBe(true);
  });
});
