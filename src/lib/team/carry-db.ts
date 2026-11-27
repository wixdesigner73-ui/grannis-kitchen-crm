// Database side of carrying numbers forward (T-TEAM B2; the rules are in src/lib/team/carry-forward.ts). Numbers that go
// back to the pool are CANCELLED with a reason; nothing is deleted and the customer keeps their owner.

import type { Prisma } from "@/generated/prisma/client";
import { writeAudit } from "@/lib/audit";
import { planFingerprint } from "@/lib/etaps/plan-hash";
import { assignmentDayWindow } from "@/lib/assignment";
import { getSetting } from "@/lib/settings/store";
import { dateKeyToDbDate, dbDateToDateKey, karachiDateKey, type DateKey } from "@/lib/time";
import { toCalendarData } from "@/lib/whatsapp/calendar-data";
import { decideCarry, summarizeCarry, type CarryDecision, type CarryReason, type CarrySummary } from "@/lib/team/carry-forward";

type Db = Prisma.TransactionClient;

// The agents' group calendar decides which days count towards the carry limit: the weekly hours (default Monday to Saturday) and the
// holidays entered on Assignments > Agent holidays. One person's own leave does not count (it is not the group's day off).
async function loadAgentCalendar(db: Db, fromDay: DateKey) {
  const [schedules, closures] = await Promise.all([
    db.dutySchedule.findMany({ where: { scope: "AGENTS", userId: null } }),
    db.calendarClosure.findMany({ where: { scope: "AGENTS", userId: null, date: { gte: dateKeyToDbDate(fromDay) } } }),
  ]);
  return toCalendarData(schedules, closures);
}

const CHUNK = 500;

export type CarriedAssignment = { id: string; agentId: string; customerId: string; decision: CarryDecision };

// Every PENDING assignment dated before today, with the verdict for each.
export async function planCarry(db: Db, now: Date, only?: { assignmentIds?: readonly string[]; agentId?: string }): Promise<CarriedAssignment[]> {
  const today = karachiDateKey(now);
  const [maxWorkingDays, recentOrderDays] = await Promise.all([getSetting("CARRY_FORWARD_MAX_WORKING_DAYS", db), getSetting("RECENT_ORDER_DAYS", db)]);
  const { assignDate, eligibilityCutoff, recentOrderCutoff } = assignmentDayWindow(now, recentOrderDays);

  const rows = await db.dailyAssignment.findMany({
    where: {
      status: "PENDING",
      assignDate: { lt: assignDate },
      ...(only?.assignmentIds ? { id: { in: [...only.assignmentIds] } } : {}),
      ...(only?.agentId ? { agentId: only.agentId } : {}),
    },
    select: {
      id: true,
      agentId: true,
      customerId: true,
      assignDate: true,
      agent: { select: { agentStatus: true } },
      customer: { select: { blacklisted: true, callingEligible: true, callPausedUntil: true, nextContactDate: true, lastOrderDate: true } },
    },
  });

  const oldest = rows.reduce<DateKey | null>((min, r) => { const k = dbDateToDateKey(r.assignDate); return min === null || k < min ? k : min; }, null);
  const calendar = oldest ? await loadAgentCalendar(db, oldest) : { schedules: [], closures: [] };

  const stopped = new Set<string>();
  const ids = [...new Set(rows.map((r) => r.customerId))];
  for (let i = 0; i < ids.length; i += CHUNK) {
    const entries = await db.stopListEntry.findMany({ where: { customerId: { in: ids.slice(i, i + CHUNK) }, clearedAt: null }, select: { customerId: true } });
    for (const e of entries) stopped.add(e.customerId);
  }

  return rows.map((r) => ({
    id: r.id,
    agentId: r.agentId,
    customerId: r.customerId,
    decision: decideCarry({
      assignDate: dbDateToDateKey(r.assignDate),
      today,
      endOfToday: eligibilityCutoff,
      recentOrderCutoff,
      maxWorkingDays,
      calendar,
      agentActive: r.agent.agentStatus === "ACTIVE",
      customer: {
        blacklisted: r.customer.blacklisted,
        callingEligible: r.customer.callingEligible,
        hasActiveStop: stopped.has(r.customerId),
        callPausedUntil: r.customer.callPausedUntil ? dbDateToDateKey(r.customer.callPausedUntil) : null,
        nextContactAt: r.customer.nextContactDate,
        lastOrderAt: r.customer.lastOrderDate,
      },
    }),
  }));
}

export type CarryPreview = CarrySummary & { perAgent: { agentId: string; returned: number }[] };

export async function previewCarry(db: Db, now: Date): Promise<CarryPreview> {
  const planned = await planCarry(db, now);
  const perAgent = new Map<string, number>();
  for (const p of planned) if (!p.decision.keep) perAgent.set(p.agentId, (perAgent.get(p.agentId) ?? 0) + 1);
  return { ...summarizeCarry(planned.map((p) => p.decision)), perAgent: [...perAgent].map(([agentId, returned]) => ({ agentId, returned })) };
}

// What the Owner read on the screen, so "Turn on" acts on exactly that (a number that changed in between refuses).
export const carryHash = (preview: Pick<CarryPreview, "total" | "kept" | "returned" | "byReason">) =>
  planFingerprint({ total: preview.total, kept: preview.kept, returned: preview.returned, byReason: preview.byReason });

// Cancels the numbers that must go back to the pool. One audit entry holds the counts. Returns how many went back.
export async function releaseCarried(db: Db, now: Date, actor: { id: string | null }, action = "CARRY_FORWARD_RETURNED"): Promise<CarrySummary> {
  const planned = await planCarry(db, now);
  const byReason = new Map<CarryReason, string[]>();
  for (const p of planned) {
    if (p.decision.keep) continue;
    byReason.set(p.decision.reason, [...(byReason.get(p.decision.reason) ?? []), p.id]);
  }
  for (const [reason, ids] of byReason) {
    for (let i = 0; i < ids.length; i += CHUNK) {
      await db.dailyAssignment.updateMany({ where: { id: { in: ids.slice(i, i + CHUNK) }, status: "PENDING" }, data: { status: "CANCELLED", endReason: reason, endedAt: now } });
    }
  }
  const summary = summarizeCarry(planned.map((p) => p.decision));
  if (summary.returned > 0) {
    await writeAudit(db, { actorId: actor.id, action, targetType: "DailyAssignment", after: { total: summary.total, kept: summary.kept, returned: summary.returned, byReason: summary.byReason } });
  }
  return summary;
}

// A deactivated agent's open numbers go back to the pool at once (whatever the carry switch says): nobody is working them.
export async function returnAgentNumbers(db: Db, agentId: string, actor: { id: string }): Promise<number> {
  const result = await db.dailyAssignment.updateMany({ where: { agentId, status: "PENDING" }, data: { status: "CANCELLED", endReason: "AGENT_DEACTIVATED", endedAt: new Date() } });
  if (result.count > 0) {
    await writeAudit(db, { actorId: actor.id, action: "AGENT_NUMBERS_RETURNED", targetType: "User", targetId: agentId, after: { returned: result.count } });
  }
  return result.count;
}
