import { spawn } from "node:child_process";

/**
 * Stops an embedded-postgres cluster cleanly with a bounded Windows fallback so
 * lingering child handles do not keep local test or seed runners alive forever.
 */
export async function stopEmbeddedPgSafe(pg, timeoutMs = 4000) {
  if (!pg) return;
  await Promise.race([
    pg.stop().catch(() => {}),
    new Promise((resolve) => setTimeout(resolve, timeoutMs)),
  ]);
  const pid = pg.process?.pid;
  if (process.platform === "win32" && pid) {
    try {
      spawn("taskkill", ["/pid", String(pid), "/f", "/t"], { stdio: "ignore" });
    } catch {
      // Ignore if already terminated
    }
  }
}
