import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootEnvPath = path.resolve(__dirname, "../../../../.env");

if (process.env.NODE_ENV !== "test") {
  dotenv.config({ path: rootEnvPath });
}

const allowedOriginSchema = z
  .string()
  .min(1)
  .transform((raw) =>
    raw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  )
  .refine((origins) => origins.length > 0, "ALLOWED_ORIGINS must contain at least one origin")
  .refine(
    (origins) =>
      origins.every((o) => {
        if (o.includes("*")) return false;
        try {
          const u = new URL(o);
          return u.origin === o && (u.protocol === "http:" || u.protocol === "https:");
        } catch {
          return false;
        }
      }),
    "ALLOWED_ORIGINS must contain exact http(s) origins without wildcards or paths",
  );

const envSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
    APP_URL: z.string().url(),
    ALLOWED_ORIGINS: allowedOriginSchema,
    DATABASE_URL: z
      .string()
      .min(1)
      .refine(
        (v) => v.startsWith("postgresql://") || v.startsWith("postgres://"),
        "DATABASE_URL must be a PostgreSQL connection string",
      ),
    DIRECT_DATABASE_URL: z.string().optional().default(""),
    TEST_DATABASE_URL: z.string().optional().default(""),
    PRISMA_POOL_MAX: z.coerce.number().int().min(1).max(20).default(5),
    BETTER_AUTH_SECRET: z.string().min(32, "BETTER_AUTH_SECRET must be at least 32 characters"),
    CSRF_SECRET: z.string().min(32, "CSRF_SECRET must be at least 32 characters"),
    PAYMENTS_MODE: z.enum(["simulator", "razorpay_test"]),
    RAZORPAY_KEY_ID: z.string().optional().default(""),
    RAZORPAY_KEY_SECRET: z.string().optional().default(""),
    RAZORPAY_WEBHOOK_SECRET: z.string().optional().default(""),
    STORAGE_MODE: z.enum(["seed_only", "local_dev"]).default("seed_only"),
    EMAIL_MODE: z.enum(["dev_sink", "blocked"]).default("dev_sink"),
    TRUST_PROXY: z.enum(["0", "1"]).default("0"),
    ENABLE_HSTS: z.enum(["0", "1"]).default("0"),
    AUTH_RATE_LIMIT_MAX: z.coerce.number().int().min(1).max(10000).default(30),
  })
  .superRefine((data, ctx) => {
    const keyId = data.RAZORPAY_KEY_ID.trim();
    if (keyId.startsWith("rzp_live_")) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["RAZORPAY_KEY_ID"],
        message: "Live Razorpay keys (rzp_live_*) are strictly prohibited; sandbox/simulator only.",
      });
    }

    if (data.PAYMENTS_MODE === "razorpay_test") {
      if (!keyId.startsWith("rzp_test_")) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["RAZORPAY_KEY_ID"],
          message: "RAZORPAY_KEY_ID must start with rzp_test_ when PAYMENTS_MODE=razorpay_test.",
        });
      }
      if (data.RAZORPAY_KEY_SECRET.trim().length < 8) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["RAZORPAY_KEY_SECRET"],
          message: "RAZORPAY_KEY_SECRET is required when PAYMENTS_MODE=razorpay_test.",
        });
      }
    }

    if (data.NODE_ENV === "production" && data.STORAGE_MODE === "local_dev") {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["STORAGE_MODE"],
        message: "STORAGE_MODE=local_dev is forbidden in production on ephemeral filesystems.",
      });
    }
  });

export type AppConfig = z.infer<typeof envSchema>;

export function parseConfig(rawEnv: NodeJS.ProcessEnv = process.env): AppConfig {
  const result = envSchema.safeParse(rawEnv);
  if (!result.success) {
    const issues = result.error.issues
      .map((i) => `${i.path.join(".") || "env"}: ${i.message}`)
      .join("; ");
    throw new Error(`Invalid MarketNest API environment configuration: ${issues}`);
  }
  return result.data;
}
