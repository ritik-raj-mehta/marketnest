# MarketNest — Authorization & Permission Matrix (`docs/permissions.md`)

## 1. Security Principles
- **Deny by Default:** Unauthenticated users see only public marketplace & storefront resources (`ACTIVE` shops, `PUBLISHED` & `APPROVED` products). Every private endpoint requires explicit middleware authorization.
- **Two Separate Checks:**
  1. **Shop-Scoped Staff RBAC** (`Membership` + `Role` + `Permission` capabilities).
  2. **Subscription Entitlement & Shop Policy** (expired/suspended subscription blocks new listings/selling while preserving fulfilment, return review, refund execution, and support visibility for existing orders).
- **Mandatory MFA:** Seller `OWNER` actions (shop settings, staff management, billing, ownership transfer, high-value refunds) and all Platform Admin actions (`SUPER_ADMIN`, `MODERATOR`, `SUPPORT`) require `user.twoFactorEnabled === true` and an MFA-verified session.
- **No Unrestricted Impersonation:** Platform support/admins cannot silently log in as a seller or customer or inspect secrets/credentials.

## 2. Shop-Scoped Capabilities
| Capability | Description | Default Owner | Manager | Catalog Editor | Fulfilment Staff | Finance Viewer |
| --- | --- | --- | --- | --- | --- | --- |
| `products.read` | View shop products including drafts/archived | Yes | Yes | Yes | Yes | No |
| `products.create` | Create new products & variants (subject to plan limit) | Yes | Yes | Yes | No | No |
| `products.update` | Edit product details, prices, media | Yes | Yes | Yes | No | No |
| `products.archive` | Archive/unpublish listings | Yes | Yes | Yes | No | No |
| `inventory.read` | View stock levels & movement ledger | Yes | Yes | Yes | Yes | No |
| `inventory.adjust` | Record manual stock adjustments | Yes | Yes | No | Yes | No |
| `orders.read` | View shop `SellerOrder`s & customer shipping info needed for fulfilment | Yes | Yes | No | Yes | Yes |
| `orders.fulfil` | Update shipment & fulfilment states | Yes | Yes | No | Yes | No |
| `returns.review` | Approve or reject customer return requests | Yes | Yes | No | Yes | No |
| `refunds.request` | Initiate refund request for a shop order | Yes | Yes | No | Yes | No |
| `refunds.approve` | Approve & trigger refund execution (bounded by `maxRefundLimitMinor`) | Yes | Yes | No | No | No |
| `reports.read` | View shop analytics, commissions & simulated settlements | Yes | Yes | No | No | Yes |
| `staff.invite` | Invite new shop staff members | Yes | Yes | No | No | No |
| `staff.manage` | Create/edit custom roles, assign roles, remove staff (bounded by delegation rule) | Yes | No | No | No | No |
| `billing.manage` | Manage seller subscription plan & sandbox billing | Yes | No | No | No | No |
| `shop.settings.manage` | Edit storefront branding, policies, and shop status | Yes | No | No | No | No |

## 3. Anti-Escalation & Isolation Rules
1. **Cross-Shop Isolation:** Every seller route resolves `:shopId` (or `:slug` -> `shopId`), verifies an `ACTIVE` `Membership` for `(req.user.id, shopId)` in PostgreSQL, and scopes **all list queries and individual record lookups** by `shopId`. Modifying another seller's `productId`, `orderId`, or `roleId` fails with `403 Forbidden` or `404 Not Found` (without leaking existence across tenants).
2. **Delegation Boundary:** When creating/editing a custom role or assigning a role to staff, Express checks `actorEffectivePermissions ⊇ assignedPermissions`. A manager or custom role cannot grant a capability they do not hold, and cannot create a role with a higher `maxRefundLimitMinor` than their own.
3. **Final Owner Protection:** Express refuses any request that removes, suspends, or demotes the last remaining `OWNER` membership of a shop (`409 Conflict`).
4. **Ownership Transfer:** Only the current `OWNER` with verified MFA can initiate/confirm ownership transfer to another active shop member inside a database transaction, atomically updating `Shop.ownerId`, memberships, and `AuditEntry`.
5. **Immediate Revocation:** `cookieCache` is disabled on Better Auth sessions, and Express queries current `Membership` and `RolePermission` rows from PostgreSQL on every request (and inside sensitive transactions). Removing a user or revoking a permission takes effect on the very next request.

## 4. Platform Administration Tier Matrix
| Capability | `SUPER_ADMIN` | `MODERATOR` | `SUPPORT` |
| --- | --- | --- | --- |
| View & review `SellerApplication`s | Yes | Yes | No |
| Suspend / reactivate `Shop`s | Yes | Yes | No |
| Moderate `Product` listings & `Review`s | Yes | Yes | No |
| Create / edit seller `Plan`s | Yes | No | No |
| Manage platform staff roles | Yes | No | No |
| Inspect disputes & customer support cases | Yes | No | Yes |
| View payment/webhook reconciliation diagnostics (redacted) | Yes | No | Yes (read-only) |
| Trigger admin diagnostic reconciliation / dispute resolution | Yes | No | Limited (dispute notes) |
| Inspect full `AuditEntry` logs | Yes | Scoped (moderation) | Scoped (support) |
