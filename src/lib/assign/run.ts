import type { Prisma } from "@/generated/prisma/client";
import { generateDailyAssignments, type GenerateAssignmentsResult } from "@/lib/assignment";
import { isSwitchOn } from "@/lib/settings/store";
import { releaseCarried } from "@/lib/team/carry-db";
import type { CarrySummary } from "@/lib/team/carry-forward";

// The daily run itself, shared by the "Run now" button (a person) and the scheduler (the system, actorId null) so both do exactly the
// same thing: with the carry-forward switch ON, every uncalled number from earlier days is checked again first (the ones over the limit or
// no longer allowed go back to the pool), then the engine tops every active, on-duty agent up to the daily target. It only tops up, so
// running it twice changes nothing the second time.
export async function runDailyCore(
  tx: Prisma.TransactionClient,
  now: Date,
  actorId: string | null
): Promise<{ result: GenerateAssignmentsResult; carried: CarrySummary | null }> {
  const carried = (await isSwitchOn("CARRY_FORWARD_MODE", tx)) ? await releaseCarried(tx, now, { id: actorId }) : null;
  const result = await generateDailyAssignments(tx, now, { actorId });
  return { result, carried };
}
