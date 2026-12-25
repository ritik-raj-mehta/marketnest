import { prismaAdapter } from "@better-auth/prisma-adapter";
import type { PrismaClient } from "@prisma/client";
import { betterAuth } from "better-auth";
import { twoFactor } from "better-auth/plugins";
import type { AppConfig } from "../config/env.js";
import type { Logger } from "./logger.js";

export function createAuth(config: AppConfig, prisma: PrismaClient, logger: Logger) {
  return betterAuth({
    appName: "MarketNest",
    baseURL: config.APP_URL,
    basePath: "/api/auth",
    secret: config.BETTER_AUTH_SECRET,
    database: prismaAdapter(prisma, {
      provider: "postgresql",
    }),
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 10,
      maxPasswordLength: 128,
      requireEmailVerification: false,
      async sendResetPassword({ user }) {
        if (config.EMAIL_MODE === "dev_sink" && config.NODE_ENV !== "production") {
          await prisma.emailOutbox.create({
            data: {
              toEmail: user.email,
              subject: "MarketNest Password Reset Request",
              // Never persist raw reset tokens or secret links into outbox logs
              bodyPreview: "Password reset initiated via local dev sink (token redacted).",
              template: "password_reset",
              status: "QUEUED_DEV_SINK",
              deliveryMode: config.EMAIL_MODE,
            },
          });
          logger.info("Password reset recorded in dev mail sink", {
            userId: user.id,
            email: user.email,
          });
          return;
        }

        await prisma.emailOutbox.create({
          data: {
            toEmail: user.email,
            subject: "MarketNest Password Reset Request",
            bodyPreview: "Email delivery unavailable in zero-spend hosted mode.",
            template: "password_reset",
            status: "BLOCKED_NO_PROVIDER",
            deliveryMode: config.EMAIL_MODE,
            error: "No verified zero-cost hosted email provider is configured.",
          },
        });
        logger.warn("Password reset email delivery blocked (no hosted email provider)", {
          userId: user.id,
        });
      },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 7,
      updateAge: 60 * 60 * 24,
      cookieCache: {
        enabled: false,
      },
    },
    user: {
      additionalFields: {
        platformRole: {
          type: "string",
          defaultValue: "USER",
          input: false,
        },
      },
    },
    trustedOrigins: config.ALLOWED_ORIGINS,
    advanced: {
      useSecureCookies: config.NODE_ENV === "production",
      defaultCookieAttributes: {
        httpOnly: true,
        sameSite: "lax",
        path: "/",
      },
    },
    plugins: [
      twoFactor({
        issuer: "MarketNest",
      }),
    ],
  });
}

export type MarketNestAuth = ReturnType<typeof createAuth>;
