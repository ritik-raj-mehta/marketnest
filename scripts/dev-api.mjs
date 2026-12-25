import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const apiDir = path.join(rootDir, "apps", "api");

function runInitialBuild() {
  return new Promise((resolve, reject) => {
    const buildProc = spawn("npx", ["tsc", "-p", "tsconfig.json"], {
      cwd: apiDir,
      stdio: "inherit",
      shell: process.platform === "win32",
    });
    buildProc.on("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`TypeScript initial build exited with ${code}`));
    });
  });
}

async function main() {
  await runInitialBuild();

  const tscWatch = spawn("npx", ["tsc", "-p", "tsconfig.json", "--watch", "--preserveWatchOutput"], {
    cwd: apiDir,
    stdio: "inherit",
    shell: process.platform === "win32",
  });

  const apiWatch = spawn("node", ["--watch", "dist/server.js"], {
    cwd: apiDir,
    stdio: "inherit",
  });

  const shutdown = () => {
    if (!tscWatch.killed) tscWatch.kill("SIGTERM");
    if (!apiWatch.killed) apiWatch.kill("SIGTERM");
    process.exit(0);
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  apiWatch.on("exit", (code) => {
    if (!tscWatch.killed) tscWatch.kill("SIGTERM");
    process.exit(code ?? 0);
  });
}

main().catch((err) => {
  console.error("Failed to start MarketNest API dev watcher:", err);
  process.exit(1);
});
