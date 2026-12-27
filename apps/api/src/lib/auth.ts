import { prismaAdapter } from "@better-auth/prisma-adapter";
import type { PrismaClient } from "@prisma/client";
import { betterAuth } from "better-auth";
import { twoFactor } from "better-auth/plugins";
import type { AppConfig } from "../config/env.js";
import type { Logger } from "./logger.js";

async function recordAuthEmailDelivery(
  prisma: PrismaClient,
  config: AppConfig,
  logger: Logger,
  params: {
    userId: string;
    email: string;
    subject: string;
    template: "password_reset" | "email_verification";
    devPreview: string;
  },
): Promise<void> {
  if (config.EMAIL_MODE === "dev_sink" && config.NODE_ENV !== "production") {
    await prisma.emailOutbox.create({
      data: {
        toEmail: params.email,
        subject: params.subject,
        // Never persist raw tokens or secret links into outbox logs
        bodyPreview: params.devPreview,
        template: params.template,
        status: "QUEUED_DEV_SINK",
        deliveryMode: config.EMAIL_MODE,
      },
    });
    logger.info("Auth email recorded in dev mail sink", {
      userId: params.userId,
      email: params.email,
      template: params.template,
    });
    return;
  }

  await prisma.emailOutbox.create({
    data: {
      toEmail: params.email,
      subject: params.subject,
      bodyPreview: "Email delivery unavailable in zero-spend hosted mode.",
      template: params.template,
      status: "BLOCKED_NO_PROVIDER",
      deliveryMode: config.EMAIL_MODE,
      error: "No verified zero-cost hosted email provider is configured.",
    },
  });
  logger.warn("Auth email delivery blocked (no hosted email provider)", {
    userId: params.userId,
    template: params.template,
  });
}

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
        await recordAuthEmailDelivery(prisma, config, logger, {
          userId: user.id,
          email: user.email,
          subject: "MarketNest Password Reset Request",
          template: "password_reset",
          devPreview: "Password reset initiated via local dev sink (token redacted).",
        });
      },
    },
    emailVerification: {
      sendOnSignUp: false,
      async sendVerificationEmail({ user }) {
        await recordAuthEmailDelivery(prisma, config, logger, {
          userId: user.id,
          email: user.email,
          subject: "MarketNest Email Verification",
          template: "email_verification",
          devPreview: "Email verification recorded via local dev sink (token redacted).",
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
