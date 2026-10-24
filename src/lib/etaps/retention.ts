// Stored copies of uploaded report files are kept for UPLOAD_RAW_RETENTION_DAYS (default 90), then only
// that stored copy is removed. The upload row, its summary, issues, held rows and orders stay forever.
// There is no scheduler, so this runs after every successful upload and from a button (Owner/Manager).

import type { Prisma } from "@/generated/prisma/client";

const DAY_MS = 86_400_000;

export function rawCutoff(now: Date, days: number): Date {
  return new Date(now.getTime() - days * DAY_MS);
}

export async function clearOldStoredFiles(db: Pick<Prisma.TransactionClient, "reportUpload">, now: Date, days: number): Promise<number> {
  const result = await db.reportUpload.updateMany({
    where: { uploadedAt: { lt: rawCutoff(now, days) }, NOT: { raw: null } },
    data: { raw: null },
  });
  return result.count;
}
