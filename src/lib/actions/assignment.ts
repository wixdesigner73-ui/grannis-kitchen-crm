"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/dal";
import { generateDailyAssignments, type GenerateAssignmentsResult } from "@/lib/assignment";
import { isSwitchOn } from "@/lib/settings/store";
import { releaseCarried } from "@/lib/team/carry-db";

export async function runDailyAssignment(): Promise<GenerateAssignmentsResult> {
  const session = await requirePermission("assignments.run"); // Owner and Manager

  const now = new Date();
  const { result, carried } = await prisma.$transaction(
    async (tx) => {
      // With the carry-forward switch ON, every uncalled number from earlier days is checked again first: the ones that are
      // over the limit or no longer allowed go back to the pool, so the engine below can hand them out again.
      const carried = (await isSwitchOn("CARRY_FORWARD_MODE", tx)) ? await releaseCarried(tx, now, { id: session.user.id }) : null;
      return { result: await generateDailyAssignments(tx, now, { actorId: session.user.id }), carried };
    },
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
