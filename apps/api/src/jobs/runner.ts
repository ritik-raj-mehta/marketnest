import type { PrismaClient } from "@prisma/client";
import type { Logger } from "../lib/logger.js";

export type JobHandler = (payload: unknown) => Promise<void>;

export interface JobRunner {
  register(type: string, handler: JobHandler): void;
  enqueue(type: string, payload: unknown, idempotencyKey?: string, maxAttempts?: number): Promise<void>;
  processBatch(limit?: number): Promise<number>;
}

const LEASE_MS = 60_000;

export function createJobRunner(prisma: PrismaClient, logger: Logger): JobRunner {
  const handlers = new Map<string, JobHandler>();

  return {
    register(type: string, handler: JobHandler) {
      handlers.set(type, handler);
    },

    async enqueue(type: string, payload: unknown, idempotencyKey?: string, maxAttempts = 5) {
      if (idempotencyKey) {
        await prisma.job.upsert({
          where: { idempotencyKey },
          create: {
            type,
            payloadJson: payload as object,
            idempotencyKey,
            maxAttempts,
          },
          update: {},
        });
        return;
      }

      await prisma.job.create({
        data: {
          type,
          payloadJson: payload as object,
          maxAttempts,
        },
      });
    },

    async processBatch(limit = 10): Promise<number> {
      const now = new Date();
      const leaseUntil = new Date(now.getTime() + LEASE_MS);

      const claimed = await prisma.$queryRaw<
        Array<{ id: string; type: string; payloadJson: unknown; attempts: number; maxAttempts: number }>
      >`
        UPDATE jobs
        SET
          "status" = 'PROCESSING',
          "lockedUntil" = ${leaseUntil},
          "attempts" = "attempts" + 1,
          "updatedAt" = ${now}
        WHERE "id" IN (
          SELECT "id"
          FROM jobs
          WHERE ("status" IN ('QUEUED', 'FAILED_RETRY') AND "runAfter" <= ${now})
             OR ("status" = 'PROCESSING' AND "lockedUntil" < ${now})
          ORDER BY "runAfter" ASC, "createdAt" ASC
          FOR UPDATE SKIP LOCKED
          LIMIT ${limit}
        )
        RETURNING "id", "type", "payloadJson", "attempts", "maxAttempts"
      `;

      for (const job of claimed) {
        const handler = handlers.get(job.type);
        if (!handler) {
          await prisma.job.update({
            where: { id: job.id },
            data: {
              status: "DEAD_LETTER",
              lockedUntil: null,
              lastError: `No registered handler for job type "${job.type}"`,
            },
          });
          continue;
        }

        try {
          await handler(job.payloadJson);
          await prisma.job.update({
            where: { id: job.id },
            data: {
              status: "SUCCEEDED",
              lockedUntil: null,
              lastError: null,
            },
          });
        } catch (err) {
          const errorMsg = err instanceof Error ? err.message : String(err);
          const exhausted = job.attempts >= job.maxAttempts;
          const backoffMs = Math.min(600_000, 5_000 * Math.pow(2, job.attempts - 1));
          logger.warn("Background job execution failed", {
            jobId: job.id,
            jobType: job.type,
            attempts: job.attempts,
            exhausted,
          });
          await prisma.job.update({
            where: { id: job.id },
            data: {
              status: exhausted ? "DEAD_LETTER" : "FAILED_RETRY",
              lockedUntil: null,
              runAfter: new Date(Date.now() + backoffMs),
              lastError: errorMsg.slice(0, 500),
            },
          });
        }
      }

      return claimed.length;
    },
  };
}
