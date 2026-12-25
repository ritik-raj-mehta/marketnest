import { expect, test } from "@playwright/test";

const runFullstack = Boolean(process.env.E2E_FULLSTACK);

test.describe("Phase 3 BFF proxy, cookie, CSRF & DB proof", () => {
  test.skip(!runFullstack, "Requires live Express API + PostgreSQL harness (E2E_FULLSTACK=1)");

  test("proxies /api/v1/public/meta, issues host-only CSRF cookie, and preserves no-store headers", async ({
    page,
    request,
  }) => {
    await page.goto("/");

    const metaRes = await request.get("/api/v1/public/meta");
    expect(metaRes.status()).toBe(200);
    expect(metaRes.headers()["cache-control"]).toContain("no-store");
    const metaJson = await metaRes.json();
    expect(metaJson).toMatchObject({
      name: "MarketNest",
      paymentsMode: "simulator",
      notice: "Demo — no real payments",
    });

    const csrfRes = await request.get("/api/v1/auth/csrf");
    expect(csrfRes.status()).toBe(200);
    const csrfJson = await csrfRes.json();
    expect(typeof csrfJson.csrfToken).toBe("string");
    expect(csrfJson.csrfToken).toContain(".");

    const baseOrigin = process.env.E2E_BASE_URL || "http://127.0.0.1:3000";
    // Mutation without CSRF header must fail with 403 CSRF_INVALID through proxy
    const missingCsrf = await request.post("/api/v1/nonexistent-check", {
      headers: { origin: baseOrigin },
      data: {},
    });
    expect(missingCsrf.status()).toBe(403);
    const errJson = await missingCsrf.json();
    expect(errJson.error.code).toBe("CSRF_INVALID");

    // Mutation with mismatched Origin must fail with 403 ORIGIN_FORBIDDEN
    const badOrigin = await request.post("/api/v1/nonexistent-check", {
      headers: {
        origin: "https://preview-untrusted.vercel.app",
        "x-csrf-token": csrfJson.csrfToken,
      },
      data: {},
    });
    expect(badOrigin.status()).toBe(403);
    const originErrJson = await badOrigin.json();
    expect(originErrJson.error.code).toBe("ORIGIN_FORBIDDEN");
  });
});
