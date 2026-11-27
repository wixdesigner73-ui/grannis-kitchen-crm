import type { PrismaClient } from "@/generated/prisma/client";
import { writeAudit } from "@/lib/audit";
import { ranToday } from "@/lib/assign/db";
import { agentDayFor } from "@/lib/assign/calendar-db";
import { runDailyCore } from "@/lib/assign/run";
import { decideScheduledRun, type ScheduleSkipReason } from "@/lib/schedule/decide";
import { getSetting, isSwitchOn } from "@/lib/settings/store";
import { minutesSinceMidnightKarachi, todayDateKey } from "@/lib/time";

export type ScheduledOutcome =
  | { status: "RAN"; assigned: number; agentsUsed: number; returnedToPool: number | null }
  | { status: "SKIPPED"; reason: ScheduleSkipReason }
  | { status: "FAILED"; message: string };

// One number for pg_advisory_xact_lock: two overlapping calls (a slow run and the next 10-minute call) queue up here, and the second one then
// finds that today's run already happened.
const LOCK_KEY = 730_225_001;
// A failure is written to the audit log at most once an hour, so a problem that lasts all day does not bury the log.
const FAILURE_LOG_EVERY_MS = 60 * 60 * 1000;

// What the scheduler endpoint does. Never throws: a failure is logged (AUTO_ASSIGNMENT_FAILED, which turns the dashboard banner red until
// the next good run) and returned as FAILED. A run writes RUN_DAILY_ASSIGNMENT with no actor (the system), the same entry as the button,
// so "has today's run happened" and the banner work the same for both.
export async function runScheduled(client: PrismaClient, now: Date = new Date()): Promise<ScheduledOutcome> {
  try {
    return await client.$transaction(
      async (tx): Promise<ScheduledOutcome> => {
        // $executeRaw, not $queryRaw: the function returns void, which Prisma cannot read back as a result row
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_KEY})`;
        const [switchOn, runTime] = await Promise.all([isSwitchOn("AUTO_ASSIGN_MODE", tx), getSetting("ASSIGNMENT_RUN_TIME", tx)]);
        const day = todayDateKey(now);
        const decision = decideScheduledRun({
          switchOn,
          // the agents' calendar: Sunday and any holiday or closure entered for them. A broken calendar row throws, so the run fails
          // loudly (red banner) instead of quietly running on a day nobody works.
          workingDay: (await agentDayFor(tx, day)).working,
          minutesNow: minutesSinceMidnightKarachi(now),
          runTime,
          ranToday: await ranToday(tx, day),
        });
        if (decision.action === "SKIP") return { status: "SKIPPED", reason: decision.reason };

        const { result, carried } = await runDailyCore(tx, now, null);
        await writeAudit(tx, {
          actorId: null,
          action: "RUN_DAILY_ASSIGNMENT",
          targetType: "DailyAssignment",
          metadata: { ...result, source: "SCHEDULE", ...(carried ? { returnedToPool: carried.returned } : {}) },
        });
        return { status: "RAN", assigned: result.assigned, agentsUsed: result.agentsUsed, returnedToPool: carried ? carried.returned : null };
      },
      { timeout: 120_000, maxWait: 20_000 }
    );
  } catch (error) {
    // one tidy line (Prisma errors span several lines of code excerpt)
    const message = (error instanceof Error ? error.message : String(error)).replace(/\s+/g, " ").trim().slice(0, 300);
    try {
      const recent = await client.auditLog.count({ where: { action: "AUTO_ASSIGNMENT_FAILED", createdAt: { gte: new Date(now.getTime() - FAILURE_LOG_EVERY_MS) } } });
      if (recent === 0) {
        await writeAudit(client, { actorId: null, action: "AUTO_ASSIGNMENT_FAILED", targetType: "DailyAssignment", metadata: { message } });
      }
    } catch {
      // the database itself is unreachable: nothing more can be written; the endpoint still answers FAILED so Railway marks the run failed
    }
    return { status: "FAILED", message };
  }
}
