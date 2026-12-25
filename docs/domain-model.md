# MarketNest — Domain Model & State Machines (`docs/domain-model.md`)

## 1. Money & Precision Rules
- **Representation:** All monetary fields use integer **minor units** (`INR` paise: `100` paise = ₹1.00) stored in PostgreSQL `INTEGER` / `BIGINT` (`*Minor` suffix, e.g., `unitPriceMinor`, `totalMinor`) with explicit `currency` (`"INR"`).
- **Bounds:** Item prices, quantities, discounts, and order totals are validated with explicit safe bounds (`0 <= amountMinor <= 1_000_000_000`, `1 <= qty <= 999`).
- **Deterministic Rounding & Allocation:**
  - Discounts, delivery shares, commissions, and partial refunds across multiple `SellerOrder`s or `OrderLine`s use **largest-remainder (Hamilton) allocation** in integer arithmetic.
  - Invariant: `SUM(child.amountMinor) === parent.amountMinor` strictly for every split.
  - Floating-point arithmetic (`Number` division for prices without integer remainder distribution) is prohibited for persisted financial quantities.

## 2. Core Entities (31 Named Entities + Supporting Models)

### Identity & Access
1. **User:** Platform account (`id`, `email`, `name`, `emailVerified`, `platformRole`, `twoFactorEnabled`, `createdAt`). One account spans customer shopping, shop memberships, and optional platform staff roles.
2. **Session:** Opaque database-backed session (`id`, `token`, `userId`, `expiresAt`, `ipAddress`, `userAgent`). Never cached in cookies (`cookieCache: false`).
3. **Shop:** Vendor storefront (`id`, `slug`, `name`, `description`, `bannerUrl`, `logoUrl`, `status`, `ownerId`, `createdAt`).
4. **Membership:** Associates `User` with `Shop` and `Role` (`id`, `shopId`, `userId`, `roleId`, `status`, `invitedByUserId`, `createdAt`). Unique `(shopId, userId)`.
5. **Role:** Shop-scoped role (`id`, `shopId`, `key`, `name`, `isSystem`, `maxRefundLimitMinor`). Default system roles (`OWNER`, `MANAGER`, `CATALOG_EDITOR`, `FULFILMENT_STAFF`, `FINANCE_VIEWER`) + owner-created custom roles.
6. **Permission:** Canonical capability catalog (`id`, `code`, `description`, `category`).
   *(Supporting join model: `RolePermission(roleId, permissionId)`)*

### Seller Onboarding & Subscriptions
7. **SellerApplication:** Applicant shop proposal (`id`, `applicantUserId`, `proposedName`, `proposedSlug`, `businessSummary`, `status`, `reviewedByUserId`, `reviewNotes`). Synthetic demo data only — no real KYC documents collected.
8. **Plan:** Platform seller plan (`id`, `code`, `name`, `monthlyPriceMinor`, `currency`, `maxActiveProducts`, `maxStaffSeats`, `commissionBps`, `isActive`).
9. **Subscription:** Shop's subscription record (`id`, `shopId`, `planId`, `status`, `providerMode`, `providerSubscriptionId`, `currentPeriodStart`, `currentPeriodEnd`, `graceEndsAt`).

### Catalogue & Inventory
10. **Category:** Hierarchical or flat marketplace category (`id`, `slug`, `name`, `parentId`).
11. **Product:** Shop listing (`id`, `shopId`, `categoryId`, `slug`, `title`, `description`, `status`, `moderationStatus`, `searchVector`).
12. **Variant:** Purchasable SKU (`id`, `productId`, `sku`, `title`, `attributesJson`, `priceMinor`, `compareAtPriceMinor`, `currency`, `stockOnHand`, `stockReserved`, `isActive`). Invariant: `stockOnHand >= 0`, `stockReserved >= 0`, `available = stockOnHand - stockReserved >= 0`.
13. **ProductMedia:** Committed seed or dev-validated product image (`id`, `productId`, `url`, `altText`, `sortOrder`, `storageMode`).
14. **InventoryMovement:** Immutable stock ledger (`id`, `shopId`, `variantId`, `kind`, `quantityDelta`, `reservedDelta`, `referenceType`, `referenceId`, `actorUserId`, `note`, `createdAt`). Never updated or deleted.
15. **Reservation:** Time-bounded checkout stock lock (`id`, `checkoutAttemptId`, `variantId`, `shopId`, `quantity`, `status`, `expiresAt`, `committedAt`, `releasedAt`).

### Cart, Checkout & Orders
16. **Cart:** Customer persistent cart (`id`, `userId`, `updatedAt`). *(Supporting `CartItem(id, cartId, variantId, quantity)` + `WishlistItem`, `Address`)*
17. **CheckoutAttempt:** Idempotent checkout orchestration record (`id`, `userId`, `idempotencyKey`, `status`, `currency`, `subtotalMinor`, `discountMinor`, `shippingMinor`, `totalMinor`, `addressSnapshotJson`, `expiresAt`).
18. **ParentOrder:** Customer-facing order wrapper (`id`, `orderNumber`, `userId`, `checkoutAttemptId`, `currency`, `subtotalMinor`, `discountMinor`, `shippingMinor`, `totalMinor`, `paymentStatus`, `overallStatus`, `addressSnapshotJson`, `createdAt`).
19. **SellerOrder:** Shop-scoped order slice (`id`, `parentOrderId`, `shopId`, `sellerOrderNumber`, `currency`, `subtotalMinor`, `discountMinor`, `shippingMinor`, `totalMinor`, `fulfilmentStatus`, `refundStatus`, `settlementStatus`, `createdAt`).
20. **OrderLine:** Immutable line snapshot (`id`, `sellerOrderId`, `productId`, `variantId`, `productTitleSnapshot`, `variantTitleSnapshot`, `skuSnapshot`, `quantity`, `unitPriceMinor`, `lineSubtotalMinor`, `discountShareMinor`, `netTotalMinor`, `refundedQuantity`, `refundedMinor`).

### Payments, Refunds, Returns & Settlements
21. **PaymentAttempt:** Provider attempt bound to `CheckoutAttempt` / `ParentOrder` or `Subscription` (`id`, `purpose`, `checkoutAttemptId`, `parentOrderId`, `subscriptionId`, `userId`, `providerMode`, `providerOrderId`, `providerPaymentId`, `amountMinor`, `currency`, `status`, `expiresAt`, `idempotencyKey`).
22. **ProviderEvent:** Raw webhook/provider deduplication table (`id`, `provider`, `eventId`, `eventType`, `signatureValid`, `payloadJson`, `processedAt`, `processingStatus`). Unique `(provider, eventId)`.
23. **Refund:** Refund execution ledger (`id`, `parentOrderId`, `sellerOrderId`, `paymentAttemptId`, `requestedByUserId`, `approvedByUserId`, `amountMinor`, `currency`, `reason`, `status`, `providerRefundId`, `idempotencyKey`, `createdAt`).
24. **Return:** Customer cancellation/return request (`id`, `sellerOrderId`, `orderLineId`, `userId`, `kind`, `reason`, `quantity`, `status`, `reviewedByUserId`, `restockApplied`, `refundId`, `createdAt`).
25. **CommissionEntry:** Platform simulated fee ledger (`id`, `sellerOrderId`, `shopId`, `grossMinor`, `commissionBps`, `commissionMinor`, `type` (`CHARGE`|`REVERSAL`), `createdAt`).
26. **SettlementEntry:** Simulated seller payout ledger (`id`, `sellerOrderId`, `shopId`, `netMinor`, `status`, `note`, `createdAt`). Explicitly marked simulated; no real transfers.
27. **Shipment:** Simulated delivery tracking (`id`, `sellerOrderId`, `carrier`, `trackingCode`, `status`, `dispatchedAt`, `deliveredAt`, `eventsJson`).
28. **Review:** Verified-purchase customer product review (`id`, `productId`, `userId`, `sellerOrderId`, `rating`, `title`, `body`, `moderationStatus`, `createdAt`). Unique `(productId, userId, sellerOrderId)`.

### Operations, Notifications & Governance
29. **Notification:** In-app notification (`id`, `userId`, `type`, `title`, `body`, `linkPath`, `readAt`, `createdAt`).
30. **Job:** PostgreSQL outbox/background job (`id`, `type`, `payloadJson`, `idempotencyKey`, `status`, `attempts`, `maxAttempts`, `runAfter`, `lockedUntil`, `lastError`, `createdAt`).
31. **AuditEntry:** Append-only audit log (`id`, `actorUserId`, `scopeType`, `shopId`, `action`, `targetType`, `targetId`, `metadataJson`, `requestId`, `ipAddress`, `createdAt`).

## 3. Core State Machines

### Order Lifecycle Separation
Financial state, fulfilment state, refund state, and settlement state are tracked independently:
- **PaymentStatus (`ParentOrder`):** `AWAITING_PAYMENT` -> `PAID` | `PAYMENT_FAILED` | `CANCELED` | `PAYMENT_EXCEPTION_REFUND_PENDING` -> `REFUNDED` | `PARTIALLY_REFUNDED`
- **FulfilmentStatus (`SellerOrder`):** `PENDING_PAYMENT` -> `PENDING_FULFILMENT` -> `PACKED` -> `SHIPPED` -> `DELIVERED` | `CANCELED`
- **RefundStatus (`SellerOrder`):** `NONE` -> `PARTIALLY_REFUNDED` | `REFUNDED`
- **SettlementStatus (`SellerOrder`):** `UNSETTLED` -> `ACCRUED` -> `SETTLED_SIMULATED` | `REVERSED`

### Reservation & Late-Payment Transition
1. Checkout creates `Reservation(status = ACTIVE, expiresAt = now + 15m)` and increments `Variant.stockReserved` transactionally using `SELECT ... FOR UPDATE`.
2. If payment verification arrives **before `expiresAt`**: reservation transitions to `COMMITTED`, `stockOnHand -= qty`, `stockReserved -= qty`, `InventoryMovement(SALE_COMMIT)` is appended, and `ParentOrder`/`SellerOrder` move to `PAID` / `PENDING_FULFILMENT`.
3. If `now > expiresAt` before confirmation:
   - Checkout and normal confirmation reject purchase cleanly and mark reservation `EXPIRED`, releasing `stockReserved`.
   - If a **provider webhook / reconciliation** reports payment captured **after expiry**: Express checks inside a DB lock if available unreserved stock still exists (`stockOnHand - stockReserved >= qty`).
     - If sufficient stock exists and policy allows recovery commit: commit stock and mark order `PAID`.
     - If stock was claimed by another buyer: do **not** oversell (`stockOnHand` never goes negative); transition `ParentOrder` / `PaymentAttempt` to `PAYMENT_EXCEPTION_REFUND_PENDING`, enqueue/trigger a sandbox `Refund`, and record an `AuditEntry` + customer `Notification`.
