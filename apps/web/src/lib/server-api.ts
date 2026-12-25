export function getServerApiBase(): string {
  return (process.env.API_URL || "http://127.0.0.1:4000").replace(/\/+$/, "");
}

export async function fetchPublicApi<T>(path: string): Promise<T | null> {
  try {
    const res = await fetch(`${getServerApiBase()}${path}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}
