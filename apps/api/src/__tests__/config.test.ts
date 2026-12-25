import { describe, expect, it } from "vitest";
import { parseConfig } from "../config/env.js";

function baseEnv(overrides: Record<string, string> = {}): NodeJS.ProcessEnv {
  return {
    NODE_ENV: "test",
    PORT: "4000",
    LOG_LEVEL: "info",
    APP_URL: "http://localhost:3000",
    ALLOWED_ORIGINS: "http://localhost:3000",
    DATABASE_URL: "postgresql://postgres:postgres@127.0.0.1:55432/marketnest_test?schema=public",
    BETTER_AUTH_SECRET: "a".repeat(32),
    CSRF_SECRET: "b".repeat(32),
    PAYMENTS_MODE: "simulator",
    STORAGE_MODE: "seed_only",
    EMAIL_MODE: "dev_sink",
    ...overrides,
  };
}

describe("startup environment validation", () => {
  it("accepts valid simulator configuration", () => {
    const cfg = parseConfig(baseEnv());
    expect(cfg.PAYMENTS_MODE).toBe("simulator");
    expect(cfg.ALLOWED_ORIGINS).toEqual(["http://localhost:3000"]);
  });

  it("rejects live Razorpay keys in any mode", () => {
    expect(() =>
      parseConfig(
        baseEnv({
          PAYMENTS_MODE: "razorpay_test",
          RAZORPAY_KEY_ID: "rzp_live_999999",
          RAZORPAY_KEY_SECRET: "secret_12345678",
        }),
      ),
    ).toThrow(/rzp_live/i);

    expect(() =>
      parseConfig(
        baseEnv({
          PAYMENTS_MODE: "simulator",
          RAZORPAY_KEY_ID: "rzp_live_999999",
        }),
      ),
    ).toThrow(/rzp_live/i);
  });

  it("rejects invalid PAYMENTS_MODE values", () => {
    expect(() => parseConfig(baseEnv({ PAYMENTS_MODE: "live" }))).toThrow();
  });

  it("rejects wildcard origins and production local_dev storage", () => {
    expect(() => parseConfig(baseEnv({ ALLOWED_ORIGINS: "*" }))).toThrow(/ALLOWED_ORIGINS/);
    expect(() => parseConfig(baseEnv({ ALLOWED_ORIGINS: "https://*.vercel.app" }))).toThrow(
      /ALLOWED_ORIGINS/,
    );
    expect(() =>
      parseConfig(baseEnv({ NODE_ENV: "production", STORAGE_MODE: "local_dev" })),
    ).toThrow(/local_dev/);
  });

  it("accepts valid razorpay_test keys", () => {
    const cfg = parseConfig(
      baseEnv({
        PAYMENTS_MODE: "razorpay_test",
        RAZORPAY_KEY_ID: "rzp_test_demo123",
        RAZORPAY_KEY_SECRET: "test_secret_12345",
      }),
    );
    expect(cfg.PAYMENTS_MODE).toBe("razorpay_test");
  });
});
