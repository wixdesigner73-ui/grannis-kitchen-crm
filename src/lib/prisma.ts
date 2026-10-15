import { PrismaClient } from "@/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

function createPrismaClient() {
  // Local `prisma dev` enforces connection_limit=10 server-side (baked into
  // the connection string it prints) — raising the client pool past that
  // just gets connections dropped by the server instead of queued. Cap it
  // below that ceiling so concurrent page loads don't starve each other.
  const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL!, max: 8 });
  return new PrismaClient({ adapter });
}

export const prisma = globalForPrisma.prisma ?? createPrismaClient();

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}
