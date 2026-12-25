import type { Prisma, PrismaClient } from "@prisma/client";

export type DbClientOrTx = PrismaClient | Prisma.TransactionClient;

export interface RecordAuditInput {
  actorUserId?: string | null;
  scopeType: "PLATFORM" | "SHOP" | "USER";
  shopId?: string | null;
  action: string;
  targetType: string;
  targetId: string;
  metadata?: Record<string, unknown>;
  requestId?: string | null;
  ipAddress?: string | null;
}

export async function recordAuditEntry(db: DbClientOrTx, input: RecordAuditInput): Promise<void> {
  await db.auditEntry.create({
    data: {
      actorUserId: input.actorUserId ?? null,
      scopeType: input.scopeType,
      shopId: input.shopId ?? null,
      action: input.action,
      targetType: input.targetType,
      targetId: input.targetId,
      metadataJson: (input.metadata ?? {}) as Prisma.InputJsonValue,
      requestId: input.requestId ?? null,
      ipAddress: input.ipAddress ?? null,
    },
  });
}
