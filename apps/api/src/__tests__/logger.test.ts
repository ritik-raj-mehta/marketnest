import { describe, expect, it } from "vitest";
import { redactForLog } from "../lib/logger.js";

describe("structured log redaction", () => {
  it("redacts secrets, tokens, cookies, DB URLs, payment keys, and masks emails", () => {
    const sanitized = redactForLog({
      password: "super-secret-password",
      csrfToken: "abc.def",
      cookie: "session=12345",
      razorpayKeySecret: "rzp_secret",
      databaseUrl: "postgresql://user:pass@host/db",
      email: "ritik@example.com",
      nested: {
        token: "tok_987",
        razorpayId: "rzp_test_123456",
        okField: "visible",
      },
    }) as Record<string, unknown>;

    expect(sanitized.password).toBe("[REDACTED]");
    expect(sanitized.csrfToken).toBe("[REDACTED]");
    expect(sanitized.cookie).toBe("[REDACTED]");
    expect(sanitized.razorpayKeySecret).toBe("[REDACTED]");
    expect(sanitized.databaseUrl).toBe("[REDACTED]");
    expect(sanitized.email).toBe("r***@example.com");
    const nested = sanitized.nested as Record<string, unknown>;
    expect(nested.token).toBe("[REDACTED]");
    expect(nested.razorpayId).toBe("[REDACTED_PAYMENT_KEY]");
    expect(nested.okField).toBe("visible");
  });
});
