"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/dal";
import type { GenerateAssignmentsResult } from "@/lib/assignment";
import { runDailyCore } from "@/lib/assign/run";

export async function runDailyAssignment(): Promise<GenerateAssignmentsResult> {
  const session = await requirePermission("assignments.run"); // Owner and Manager

  const now = new Date();
  const { result, carried } = await prisma.$transaction(
    // The same run the scheduler does (src/lib/assign/run.ts): the carry-forward check first, then the engine.
    (tx) => runDailyCore(tx, now, session.user.id),
    { timeout: 120_000, maxWait: 20_000 }
  );

  await prisma.auditLog.create({
    data: {
      actorId: session.user.id,
      action: "RUN_DAILY_ASSIGNMENT",
      targetType: "DailyAssignment",
      metadata: carried ? { ...result, returnedToPool: carried.returned } : result,
    },
  });

  revalidatePath("/admin/assignments");
  revalidatePath("/agent");
  revalidatePath("/admin");
  return result;
}
