"use client";

export class ApiClientError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: unknown;

  constructor(code: string, message: string, status: number, details?: unknown) {
    super(message);
    this.name = "ApiClientError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

let cachedCsrfToken: string | null = null;

async function ensureCsrfToken(): Promise<string> {
  if (cachedCsrfToken) return cachedCsrfToken;
  const res = await fetch("/api/v1/auth/csrf", {
    method: "GET",
    credentials: "include",
    cache: "no-store",
  });
  if (!res.ok) {
    throw new ApiClientError("CSRF_INVALID", "Unable to obtain security verification token", res.status);
  }
  const data = (await res.json()) as { csrfToken: string };
  cachedCsrfToken = data.csrfToken;
  return cachedCsrfToken;
}

export function clearCachedCsrfToken(): void {
  cachedCsrfToken = null;
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit & { idempotencyKey?: string } = {},
): Promise<T> {
  const method = (options.method || "GET").toUpperCase();
  const isMutation = !["GET", "HEAD", "OPTIONS"].includes(method);
  const headers = new Headers(options.headers);

  if (!headers.has("content-type") && options.body && !(options.body instanceof FormData)) {
    headers.set("content-type", "application/json");
  }

  if (options.idempotencyKey) {
    headers.set("idempotency-key", options.idempotencyKey);
  }

  if (isMutation && !path.startsWith("/api/auth/")) {
    const token = await ensureCsrfToken();
    headers.set("x-csrf-token", token);
  }

  const res = await fetch(path, {
    ...options,
    method,
    headers,
    credentials: "include",
    cache: "no-store",
  });

  if (res.status === 204) {
    return undefined as T;
  }

  const data = (await res.json().catch(() => null)) as
    | { error?: { code?: string; message?: string; details?: unknown } }
    | null;

  if (!res.ok) {
    if (res.status === 403 && data?.error?.code === "CSRF_INVALID") {
      cachedCsrfToken = null;
    }
    throw new ApiClientError(
      data?.error?.code || "INTERNAL_ERROR",
      data?.error?.message || `Request failed (${res.status})`,
      res.status,
      data?.error?.details,
    );
  }

  return data as T;
}
