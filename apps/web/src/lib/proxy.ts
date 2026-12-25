import { NextRequest, NextResponse } from "next/server";

const PROXY_TIMEOUT_MS = 20_000;

export function getApiBaseUrl(): string {
  const configured = process.env.API_URL || "http://127.0.0.1:4000";
  return configured.replace(/\/+$/, "");
}

function buildForwardHeaders(req: NextRequest): Headers {
  const headers = new Headers();
  const forwardNames = [
    "accept",
    "content-type",
    "cookie",
    "origin",
    "referer",
    "user-agent",
    "x-csrf-token",
    "x-request-id",
    "idempotency-key",
  ];

  for (const name of forwardNames) {
    const val = req.headers.get(name);
    if (val) {
      headers.set(name, val);
    }
  }

  if (!headers.has("origin") && process.env.APP_URL) {
    headers.set("origin", process.env.APP_URL);
  }

  return headers;
}

export async function proxyToExpress(req: NextRequest, upstreamPath: string): Promise<NextResponse> {
  const targetUrl = new URL(upstreamPath, getApiBaseUrl());
  targetUrl.search = req.nextUrl.search;

  const hasBody = req.method !== "GET" && req.method !== "HEAD";
  const body = hasBody ? await req.arrayBuffer() : undefined;

  try {
    const upstream = await fetch(targetUrl, {
      method: req.method,
      headers: buildForwardHeaders(req),
      body,
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(PROXY_TIMEOUT_MS),
    });

    const responseHeaders = new Headers();
    const contentType = upstream.headers.get("content-type");
    if (contentType) responseHeaders.set("content-type", contentType);

    const requestId = upstream.headers.get("x-request-id");
    if (requestId) responseHeaders.set("x-request-id", requestId);

    const contentDisposition = upstream.headers.get("content-disposition");
    if (contentDisposition) responseHeaders.set("content-disposition", contentDisposition);

    const location = upstream.headers.get("location");
    if (location) responseHeaders.set("location", location);

    // Prevent CDN or browser public caching on proxied endpoints
    responseHeaders.set("cache-control", "private, no-store, max-age=0");

    const setCookies =
      typeof upstream.headers.getSetCookie === "function"
        ? upstream.headers.getSetCookie()
        : [];
    for (const cookie of setCookies) {
      responseHeaders.append("set-cookie", cookie);
    }

    const payload = await upstream.arrayBuffer();
    return new NextResponse(payload, {
      status: upstream.status,
      headers: responseHeaders,
    });
  } catch {
    return NextResponse.json(
      {
        error: {
          code: "SERVICE_UNAVAILABLE",
          message:
            "The MarketNest demo API is waking up or temporarily unreachable. Please retry in a few seconds.",
        },
      },
      {
        status: 503,
        headers: {
          "cache-control": "private, no-store, max-age=0",
        },
      },
    );
  }
}
