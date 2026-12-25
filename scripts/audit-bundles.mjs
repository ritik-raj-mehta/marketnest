import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const staticDir = path.join(rootDir, "apps", "web", ".next", "static");

const FORBIDDEN_PATTERNS = [
  { label: "BETTER_AUTH_SECRET", regex: /BETTER_AUTH_SECRET/g },
  { label: "CSRF_SECRET", regex: /CSRF_SECRET/g },
  { label: "RAZORPAY_KEY_SECRET", regex: /RAZORPAY_KEY_SECRET/g },
  { label: "RAZORPAY_WEBHOOK_SECRET", regex: /RAZORPAY_WEBHOOK_SECRET/g },
  { label: "DATABASE_URL", regex: /DATABASE_URL/g },
  { label: "DIRECT_DATABASE_URL", regex: /DIRECT_DATABASE_URL/g },
  { label: "rzp_live_", regex: /rzp_live_[A-Za-z0-9]+/g },
  { label: "postgresql://", regex: /postgresql:\/\/[^\s"'`]+/g },
];

function walkFiles(dir) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full));
    } else if (entry.isFile()) {
      results.push(full);
    }
  }
  return results;
}

function main() {
  if (!fs.existsSync(staticDir)) {
    console.error(`Missing Next.js build static directory: ${staticDir}`);
    console.error("Run `npm run build` before auditing client bundles.");
    process.exit(1);
  }

  const allFiles = walkFiles(staticDir);
  const jsFiles = allFiles.filter((f) => f.endsWith(".js") || f.endsWith(".mjs"));
  const cssFiles = allFiles.filter((f) => f.endsWith(".css"));

  let totalJsBytes = 0;
  let totalCssBytes = 0;
  const violations = [];
  const chunkSizes = [];

  for (const file of [...jsFiles, ...cssFiles]) {
    const stat = fs.statSync(file);
    const rel = path.relative(staticDir, file).replace(/\\/g, "/");
    if (file.endsWith(".css")) {
      totalCssBytes += stat.size;
    } else {
      totalJsBytes += stat.size;
      chunkSizes.push({ rel, bytes: stat.size });
    }

    const content = fs.readFileSync(file, "utf8");
    for (const pat of FORBIDDEN_PATTERNS) {
      if (pat.regex.test(content)) {
        violations.push({ file: rel, pattern: pat.label });
      }
      pat.regex.lastIndex = 0;
    }
  }

  chunkSizes.sort((a, b) => b.bytes - a.bytes);

  console.log("Client Bundle Audit Summary (apps/web/.next/static)");
  console.log(`- Total JS chunks: ${jsFiles.length} (${(totalJsBytes / 1024).toFixed(1)} KiB raw)`);
  console.log(`- Total CSS chunks: ${cssFiles.length} (${(totalCssBytes / 1024).toFixed(1)} KiB raw)`);
  console.log("- Top 5 largest JS chunks:");
  for (const chunk of chunkSizes.slice(0, 5)) {
    console.log(`  * ${chunk.rel}: ${(chunk.bytes / 1024).toFixed(1)} KiB`);
  }

  if (violations.length > 0) {
    console.error("SECRET LEAK CHECK FAILED:");
    for (const v of violations) {
      console.error(`  - Found ${v.pattern} in ${v.file}`);
    }
    process.exit(1);
  }

  console.log("- Secret/env leakage check: PASSED (0 forbidden patterns found)");
}

main();
