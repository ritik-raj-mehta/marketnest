import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import pg from "pg";

export interface DatabaseHandles {
  pool: pg.Pool;
  prisma: PrismaClient;
  disconnect(): Promise<void>;
}

export function createPrismaDatabase(connectionString: string, maxPoolSize = 5): DatabaseHandles {
  const pool = new pg.Pool({
    connectionString,
    max: maxPoolSize,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 10_000,
  });

  const adapter = new PrismaPg(pool);
  const prisma = new PrismaClient({ adapter });

  return {
    pool,
    prisma,
    async disconnect() {
      await prisma.$disconnect();
      await pool.end();
    },
  };
}
