# MarketNest — Payments, Sandbox Integration & Reconciliation (`docs/payments.md`)

## 1. Strict Sandbox Boundary
- Allowed `PAYMENTS_MODE` values: `"simulator"` | `"razorpay_test"`.
- Startup validation **aborts immediately** if `PAYMENTS_MODE` is invalid or if `RAZORPAY_KEY_ID` starts with `rzp_live_`.
- Checkout, cart, and seller subscription billing screens render a clear, permanent banner: **"Demo — no real payments"**.
- Only payment methods supported in the active adapter are displayed (Simulator: Deterministic Card / UPI / COD Simulation; Razorpay Test Mode: Razorpay Test Checkout methods available to the test account). No real cards, real UPI PINs, or real bank transfers are accepted or stored.

## 2. PaymentProvider Interface
`apps/api/src/modules/payments/` defines a unified interface implemented by:
1. **`SimulatorPaymentProvider`** — Deterministic local provider used in automated Vitest/Playwright runs and zero-dependency demos. Supports instant simulation of `SUCCEED`, `FAIL`, `TIMEOUT_LATE_CAPTURE`, and `REFUND_FAIL` outcomes in test/sandbox flows without substituting silent fake success when `razorpay_test` is selected.
2. **`RazorpayTestPaymentProvider`** — Official `razorpay` Node SDK (`rzp_test_*` credentials):
   - Creates server-authoritative Razorpay Orders (`amount` in INR paise, `currency: "INR"`, `receipt` bound to `checkoutAttemptId`).
   - Verifies client checkout callback signatures (`razorpay_order_id|razorpay_payment_id` HMAC-SHA256 with `RAZORPAY_KEY_SECRET`) and re-verifies order/payment amount & currency before acknowledging.
   - Verifies direct webhook requests using exact raw bytes (`express.raw({ type: "application/json", limit: "128kb" })`) and `Razorpay.validateWebhookSignature`.
   - Reconciles `PENDING_PROVIDER` / timed-out attempts by querying Razorpay Orders/Payments APIs outside any open DB transaction.
   - Executes sandbox refunds against captured payments (`razorpay.payments.refund`).

> **Never silently substitute simulated success for provider verification:** When `PAYMENTS_MODE=razorpay_test`, missing/invalid provider verification or unreachable Razorpay APIs fail safely or remain pending reconciliation — never auto-succeed via simulator fallback.

## 3. Correctness Invariants
1. **No DB Transaction Around Remote API Calls:** Provider order creation, verification queries, and refund API calls execute **outside** Prisma DB transactions; state transitions commit before/after network calls with short atomic DB transactions and idempotency keys.
2. **Webhook Idempotency & Ordering:**
   - Every webhook checks `x-razorpay-signature` on raw body first.
   - Persists `ProviderEvent(provider, eventId, eventType, payloadJson)` inside a unique constraint transaction **before** returning `200 OK`. Duplicate deliveries return `200 OK (deduplicated)`.
   - Out-of-order events (`refund.processed` arriving before `payment.captured`, or `payment.captured` after `order.paid`) handle state monotonically without regressing terminal states.
3. **Reservation Expiry vs Late Capture:**
   - Checkout locks `Variant` rows for 15 minutes (`Reservation.expiresAt`).
   - If payment confirms after `expiresAt`:
     - If stock is genuinely still unreserved and checkout is recoverable, commit atomically.
     - Otherwise transition `PaymentAttempt` to `REFUND_REQUIRED_LATE`, `ParentOrder` to `PAYMENT_EXCEPTION_REFUND_PENDING`, trigger a `Refund`, and notify buyer + platform diagnostics.
4. **Multi-Shop Allocations & Refunds:**
   - Discounts and shipping are allocated deterministically across `SellerOrder`s and `OrderLine`s using largest-remainder integer paise math.
   - Concurrent refund prevention locks `SellerOrder` + `ParentOrder` and checks `requestedRefundMinor <= capturedMinor - existingNonFailedRefundsMinor`.
5. **Seller Subscriptions & Simulated Settlements:**
   - Seller plans support simulated sandbox payment (`simulator`) and Razorpay Test Mode order/subscription flow (`razorpay_test` if subscription test plans are configured; otherwise clearly marked simulated).
   - `CommissionEntry` and `SettlementEntry` record simulated marketplace fee math only; no custodial wallet or real bank transfer exists.
