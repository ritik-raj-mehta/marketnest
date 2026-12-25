const SENSITIVE_KEY_PATTERN =
  /password|secret|token|cookie|authorization|signature|totp|otp|backupcode|keyid|database_url|databaseurl|connectionstring/i;

function maskEmail(email: string): string {
  const atIndex = email.indexOf("@");
  if (atIndex <= 1) return "***@***";
  return `${email[0]}***${email.slice(atIndex)}`;
}

export function redactForLog(value: unknown, depth = 0): unknown {
  if (depth > 6) return "[MAX_DEPTH]";
  if (value === null || value === undefined) return value;

  if (typeof value === "string") {
    if (value.startsWith("postgresql://") || value.startsWith("postgres://")) {
      return "[REDACTED_DB_URL]";
    }
    if (/^rzp_(live|test)_[A-Za-z0-9]+/.test(value)) {
      return "[REDACTED_PAYMENT_KEY]";
    }
    return value;
  }

  if (typeof value !== "object") {
    return value;
  }

  if (Array.isArray(value)) {
    return value.map((item) => redactForLog(item, depth + 1));
  }

  if (value instanceof Error) {
    return {
      name: value.name,
      message: redactForLog(value.message, depth + 1),
    };
  }

  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEY_PATTERN.test(k)) {
      out[k] = "[REDACTED]";
    } else if (k.toLowerCase().includes("email") && typeof v === "string" && v.includes("@")) {
      out[k] = maskEmail(v);
    } else {
      out[k] = redactForLog(v, depth + 1);
    }
  }
  return out;
}

export type LogLevel = "debug" | "info" | "warn" | "error";

const LEVEL_RANK: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

export interface Logger {
  debug(message: string, meta?: Record<string, unknown>): void;
  info(message: string, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
  error(message: string, meta?: Record<string, unknown>): void;
}

export function createLogger(minLevel: LogLevel = "info"): Logger {
  const emit = (level: LogLevel, message: string, meta?: Record<string, unknown>) => {
    if (LEVEL_RANK[level] < LEVEL_RANK[minLevel]) return;
    const entry = {
      timestamp: new Date().toISOString(),
      level,
      message,
      ...(meta ? (redactForLog(meta) as Record<string, unknown>) : {}),
    };
    const serialized = JSON.stringify(entry);
    if (level === "error" || level === "warn") {
      console.error(serialized);
    } else {
      console.log(serialized);
    }
  };

  return {
    debug: (m, meta) => emit("debug", m, meta),
    info: (m, meta) => emit("info", m, meta),
    warn: (m, meta) => emit("warn", m, meta),
    error: (m, meta) => emit("error", m, meta),
  };
}
