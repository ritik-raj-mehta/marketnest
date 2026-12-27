export interface OpenApiDocument {
  openapi: "3.1.0";
  info: {
    title: string;
    version: string;
    description: string;
  };
  servers: Array<{ url: string; description: string }>;
  components: {
    securitySchemes: Record<string, unknown>;
    schemas: Record<string, unknown>;
  };
  paths: Record<string, Record<string, unknown>>;
}

export function buildMarketNestOpenApiSpec(serverUrl = "/"): OpenApiDocument {
  return {
    openapi: "3.1.0",
    info: {
      title: "MarketNest Sandbox Marketplace API",
      version: "0.1.0",
      description:
        "Modular Express monolith API for MarketNest (personal non-commercial portfolio demo; sandbox payments only — live keys rejected at startup).",
    },
    servers: [{ url: serverUrl, description: "Same-origin Next.js BFF proxy / Express API" }],
    components: {
      securitySchemes: {
        cookieAuth: {
          type: "apiKey",
          in: "cookie",
          name: "better-auth.session_token",
        },
        csrfToken: {
          type: "apiKey",
          in: "header",
          name: "x-csrf-token",
        },
      },
      schemas: {
        ErrorEnvelope: {
          type: "object",
          required: ["error"],
          properties: {
            error: {
              type: "object",
              required: ["code", "message"],
              properties: {
                code: { type: "string" },
                message: { type: "string" },
                requestId: { type: "string" },
              },
            },
          },
        },
        CheckoutAttemptRequest: {
          type: "object",
          required: ["addressId", "idempotencyKey"],
          properties: {
            addressId: { type: "string" },
            idempotencyKey: { type: "string", minLength: 8 },
            couponCode: { type: "string" },
          },
        },
        SubscriptionCheckoutRequest: {
          type: "object",
          required: ["planCode", "idempotencyKey"],
          properties: {
            planCode: { type: "string", example: "artisan-growth" },
            idempotencyKey: { type: "string" },
            outcome: { type: "string", enum: ["SUCCEED", "FAIL"] },
          },
        },
      },
    },
    paths: {
      "/healthz": {
        get: { summary: "Liveness check", responses: { "200": { description: "Process healthy" } } },
      },
      "/readyz": {
        get: { summary: "PostgreSQL readiness check", responses: { "200": { description: "Database connected" } } },
      },
      "/api/v1/auth/csrf": {
        get: { summary: "Issue signed CSRF token cookie + header pair", responses: { "200": { description: "CSRF token JSON" } } },
      },
      "/api/v1/identity/me": {
        get: {
          summary: "Current authenticated identity, memberships, and sandbox runtime capabilities",
          security: [{ cookieAuth: [] }],
          responses: { "200": { description: "Authenticated profile" }, "401": { description: "Unauthenticated" } },
        },
      },
      "/api/v1/public/meta": {
        get: { summary: "Public demo mode & payments mode metadata", responses: { "200": { description: "Runtime demo metadata" } } },
      },
      "/api/v1/public/openapi.json": {
        get: { summary: "Machine-readable OpenAPI 3.1 contract", responses: { "200": { description: "OpenAPI document" } } },
      },
      "/api/v1/public/products": {
        get: { summary: "PostgreSQL tsvector FTS product catalogue search & filtering", responses: { "200": { description: "Paginated published listings" } } },
      },
      "/api/v1/public/stores/{slug}": {
        get: { summary: "Public individual storefront view & active catalogue", responses: { "200": { description: "Storefront payload" }, "404": { description: "Unknown or suspended storefront" } } },
      },
      "/api/v1/wishlist": {
        get: { summary: "List customer saved wishlist items", security: [{ cookieAuth: [] }], responses: { "200": { description: "Wishlist array" } } },
        post: { summary: "Save product to wishlist", security: [{ cookieAuth: [], csrfToken: [] }], responses: { "201": { description: "Saved" } } },
      },
      "/api/v1/cart/items": {
        post: { summary: "Add product variant to customer cart", security: [{ cookieAuth: [], csrfToken: [] }], responses: { "201": { description: "Updated cart" } } },
      },
      "/api/v1/checkout/attempts": {
        post: {
          summary: "Create idempotent multi-shop checkout attempt with row-locked inventory reservations",
          security: [{ cookieAuth: [], csrfToken: [] }],
          requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/CheckoutAttemptRequest" } } } },
          responses: { "201": { description: "Reservation created" }, "200": { description: "Idempotent replay" }, "409": { description: "Out of stock" } },
        },
      },
      "/api/v1/payments/checkout/{attemptId}/razorpay-order": {
        post: { summary: "Create Razorpay Test Mode order for checkout attempt", security: [{ cookieAuth: [], csrfToken: [] }], responses: { "201": { description: "Razorpay test order created" } } },
      },
      "/api/v1/payments/checkout/{attemptId}/razorpay-verify": {
        post: { summary: "Verify Razorpay Test Mode signature + authoritative API lookup", security: [{ cookieAuth: [], csrfToken: [] }], responses: { "200": { description: "Verified & captured" } } },
      },
      "/api/v1/payments/attempts/{paymentAttemptId}/reconcile": {
        post: { summary: "Reconcile unresolved payment attempt through authoritative provider lookup", security: [{ cookieAuth: [], csrfToken: [] }], responses: { "200": { description: "Reconciliation status" } } },
      },
      "/api/v1/webhooks/razorpay": {
        post: { summary: "Raw-body HMAC-verified Razorpay webhook receiver with ProviderEvent deduplication", responses: { "200": { description: "Processed or deduplicated" }, "400": { description: "Invalid webhook signature" }, "415": { description: "Invalid webhook Content-Type" } } },
      },
      "/api/v1/shops/{shopId}/products": {
        get: { summary: "List shop catalogue (requires products.read)", security: [{ cookieAuth: [] }], responses: { "200": { description: "Shop products" } } },
        post: { summary: "Create shop listing (requires products.create & active selling plan)", security: [{ cookieAuth: [], csrfToken: [] }], responses: { "201": { description: "Created" } } },
      },
      "/api/v1/shops/{shopId}/roles": {
        get: { summary: "List shop roles & 16 capability mappings", security: [{ cookieAuth: [] }], responses: { "200": { description: "Roles" } } },
        post: { summary: "Create custom shop role enforcing anti-escalation (MFA)", security: [{ cookieAuth: [], csrfToken: [] }], responses: { "201": { description: "Created" } } },
      },
      "/api/v1/shops/{shopId}/transfer-ownership": {
        post: { summary: "Transfer shop ownership to an MFA-enabled active member (MFA)", security: [{ cookieAuth: [], csrfToken: [] }], responses: { "200": { description: "Ownership transferred" }, "403": { description: "MFA required or forbidden" } } },
      },
      "/api/v1/shops/{shopId}/orders/{sellerOrderId}/fulfilment": {
        patch: { summary: "Advance SellerOrder fulfilment state & simulated shipment tracking", security: [{ cookieAuth: [], csrfToken: [] }], responses: { "200": { description: "Transitioned" }, "409": { description: "Invalid transition" } } },
      },
      "/api/v1/admin/shops/{shopId}/status": {
        post: { summary: "Suspend or reactivate storefront (MODERATOR/SUPER_ADMIN + MFA)", security: [{ cookieAuth: [], csrfToken: [] }], responses: { "200": { description: "Updated" } } },
      },
      "/api/v1/admin/plans": {
        get: { summary: "List seller subscription tiers (SUPER_ADMIN + MFA)", security: [{ cookieAuth: [] }], responses: { "200": { description: "Plans" } } },
        post: { summary: "Create or update seller plan tier (SUPER_ADMIN + MFA)", security: [{ cookieAuth: [], csrfToken: [] }], responses: { "201": { description: "Plan saved" } } },
      },
      "/api/v1/admin/reports.csv": {
        get: { summary: "Formula-safe CSV platform order report export (SUPER_ADMIN + MFA)", security: [{ cookieAuth: [] }], responses: { "200": { description: "Sanitized CSV" } } },
      },
      "/api/v1/notifications": {
        get: { summary: "List customer/seller in-app notifications", security: [{ cookieAuth: [] }], responses: { "200": { description: "Notifications inbox" } } },
      },
    },
  };
}
