import type { Prisma } from "@/generated/prisma/client";
import { agentDay, type AgentDay } from "@/lib/schedule/agent-day";
import { dateKeyToDbDate, type DateKey } from "@/lib/time";

type Db = Prisma.TransactionClient;

// The agents' calendar from the database: the group's weekly hours and its closures (holidays) around the day asked about.
// Nobody enters weekly hours yet (the duty-calendar screen, T13), so today this is Monday to Saturday plus the holidays entered
// on Daily Assignments > Agent holidays.
export async function agentDayFor(db: Db, day: DateKey): Promise<AgentDay> {
  const date = dateKeyToDbDate(day);
  const [schedules, closures] = await Promise.all([
    db.dutySchedule.findMany({ where: { scope: "AGENTS", userId: null } }),
    db.calendarClosure.findMany({ where: { scope: "AGENTS", userId: null, date } }),
  ]);
  return agentDay(day, schedules, closures);
}

// For the screens that only draw something (the banner, the agent's empty-queue note): a broken calendar row must never stop the page,
// so they fall back to the default Monday to Saturday. The scheduled run does NOT use this: it fails loudly instead (red banner).
export async function agentDayForDisplay(db: Db, day: DateKey): Promise<AgentDay> {
  try {
    return await agentDayFor(db, day);
  } catch {
    return agentDay(day, [], []);
  }
}
