import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { proxyToExpress } from "../proxy";

describe("Next.js BFF proxyToExpress", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("forwards status, multiple Set-Cookie headers, and private no-store cache headers", async () => {
    const mockHeaders = new Headers({
      "content-type": "application/json",
      "x-request-id": "req-123",
    });
    mockHeaders.append("set-cookie", "mn_csrf=abc.def; Path=/; SameSite=Lax");
    mockHeaders.append("set-cookie", "better-auth.session_token=tok; Path=/; HttpOnly");

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: mockHeaders,
      }),
    );

    const req = new NextRequest("http://localhost:3000/api/v1/public/meta", {
      method: "GET",
      headers: { origin: "http://localhost:3000" },
    });

    const res = await proxyToExpress(req, "/api/v1/public/meta");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store, max-age=0");
    expect(res.headers.get("x-request-id")).toBe("req-123");
    const cookies = res.headers.getSetCookie();
    expect(cookies).toHaveLength(2);
  });

  it("returns 503 SERVICE_UNAVAILABLE cleanly when upstream API is waking or unreachable", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new Error("ECONNREFUSED"));

    const req = new NextRequest("http://localhost:3000/api/v1/public/meta", { method: "GET" });
    const res = await proxyToExpress(req, "/api/v1/public/meta");
    expect(res.status).toBe(503);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("SERVICE_UNAVAILABLE");
  });
});
