import { describe, expect, it } from "vitest";
import { buildMarketNestOpenApiSpec } from "../openapi.js";

describe("OpenAPI 3.1 contract spec", () => {
  it("exposes valid OpenAPI metadata, core paths, and zero secret patterns", () => {
    const spec = buildMarketNestOpenApiSpec();
    expect(spec.openapi).toBe("3.1.0");
    expect(spec.paths["/api/v1/checkout/attempts"]).toBeDefined();
    expect(spec.paths["/api/v1/webhooks/razorpay"]).toBeDefined();
    expect(spec.paths["/api/v1/admin/plans"]).toBeDefined();
    const raw = JSON.stringify(spec);
    expect(raw).not.toMatch(/rzp_live_/);
  });
});
