// T-ASSIGN, database side: checking customers against the assignment rules, assigning, moving, topping up, and the numbers
// shown on the Daily Assignments screen and the dashboard banner. The rules themselves are pure (verdict.ts, labels.ts).
// Nothing here deletes anything: a number that leaves an agent is CANCELLED with a reason and a time, and a new row is made.

import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { writeAudit } from "@/lib/audit";
import { categorizeCustomer, generateDailyAssignments } from "@/lib/assignment";
import { evaluateEligibility } from "@/lib/eligibility/evaluate";
import { loadEligibilityConfig, loadEligibilityInputs } from "@/lib/eligibility/load";
import { chunksOf } from "@/lib/etaps/customer-totals";
import { karachiDayRange, minutesSinceMidnightKarachi, todayDateKey, todayDbDate, dateKeyToDbDate, type DateKey } from "@/lib/time";
import { isOverdue } from "@/lib/schedule/decide";
import { getSetting, isSwitchOn } from "@/lib/settings/store";
import { usedOfAssignedByAgent } from "@/lib/team/agent-day-db";
import { assignmentBanner, remainingFor, shortWhen } from "@/lib/assign/labels";
import { agentDayForDisplay } from "@/lib/assign/calendar-db";
import type { ParsedList } from "@/lib/assign/phone-list";
import { countVerdicts, decide, verdictFor, type PreviewCounts, type RefusalReason, type Verdict } from "@/lib/assign/verdict";

type Db = Prisma.TransactionClient;

export type CustomerLite = { id: string; name: string; phone: string; phoneE164: string | null };

// Reasons that are handled separately (the Stop list, the phone itself, "already in an agent's list") are not repeated as refusals.
const NOT_A_REFUSAL = new Set(["STOP_LIST", "INVALID_PHONE", "IN_AGENT_LIST_TODAY"]);

export async function findCustomersByPhones(db: Db, phones: readonly { e164: string; local: string }[]): Promise<Map<string, CustomerLite>> {
  const out = new Map<string, CustomerLite>();
  const select = { id: true, name: true, phone: true, phoneE164: true } as const;
  for (const part of chunksOf([...phones], 2000)) {
    for (const c of await db.customer.findMany({ where: { phoneE164: { in: part.map((p) => p.e164) } }, select })) out.set(c.phoneE164!, c);
  }
  const missing = phones.filter((p) => !out.has(p.e164));
  for (const part of chunksOf(missing, 2000)) {
    for (const c of await db.customer.findMany({ where: { phone: { in: part.map((p) => p.local) } }, select })) {
      const p = missing.find((m) => m.local === c.phone);
      if (p) out.set(p.e164, c);
    }
  }
  return out;
}

// One verdict per customer, for giving them to `targetAgentId`. Facts are read now, so the apply never trusts an old preview.
export async function checkCustomers(db: Db, customerIds: readonly string[], targetAgentId: string, now: Date): Promise<Map<string, Verdict>> {
  const out = new Map<string, Verdict>();
  if (customerIds.length === 0) return out;
  const config = await loadEligibilityConfig(db);
  for (const ids of chunksOf([...customerIds], 500)) {
    const [customers, stops, opens, inputs] = await Promise.all([
      db.customer.findMany({ where: { id: { in: ids } }, select: { id: true, phoneE164: true, blacklisted: true, callingEligible: true } }),
      db.stopListEntry.findMany({ where: { customerId: { in: ids }, clearedAt: null }, select: { customerId: true } }),
      db.dailyAssignment.findMany({ where: { customerId: { in: ids }, status: "PENDING" }, orderBy: { assignDate: "desc" }, select: { customerId: true, agentId: true, agent: { select: { name: true } } } }),
      loadEligibilityInputs(db, ids, now),
    ]);
    const stopped = new Set(stops.map((s) => s.customerId));
    const openBy = new Map<string, { agentId: string; agentName: string }>();
    for (const o of opens) if (!openBy.has(o.customerId)) openBy.set(o.customerId, { agentId: o.agentId, agentName: o.agent.name });
    for (const c of customers) {
      const input = inputs.get(c.id);
      const reasons: RefusalReason[] = [];
      if (input) {
        const result = evaluateEligibility(input, config, now, "CALL");
        for (const r of result.reasons) if (r.blocks.includes("CALL") && !NOT_A_REFUSAL.has(r.code)) reasons.push({ code: r.code, label: r.detail || r.label });
      }
      if (!c.callingEligible) reasons.push({ code: "NOT_CALLING_ELIGIBLE", label: "The customer is marked as not to be called." });
      out.set(c.id, verdictFor({
        found: true, phoneUsable: c.phoneE164 !== null, stopped: c.blacklisted || stopped.has(c.id), reasons,
        openWith: openBy.get(c.id) ?? null, targetAgentId,
      }));
    }
  }
  return out;
}

export type PreviewRow = { phone: string; customerId: string | null; name: string | null; verdict: Verdict };
export type ListPreview = { rows: PreviewRow[]; counts: PreviewCounts; unusable: ParsedList["unusable"]; duplicates: number };

export async function previewList(db: Db, parsed: ParsedList, targetAgentId: string, now: Date): Promise<ListPreview> {
  const found = await findCustomersByPhones(db, parsed.phones);
  const verdicts = await checkCustomers(db, [...found.values()].map((c) => c.id), targetAgentId, now);
  const rows: PreviewRow[] = parsed.phones.map((p) => {
    const c = found.get(p.e164);
    if (!c) return { phone: p.local, customerId: null, name: null, verdict: { kind: "UNKNOWN" as const, reasons: [], elsewhere: null } };
    return { phone: p.local, customerId: c.id, name: c.name, verdict: verdicts.get(c.id)! };
  });
  return { rows, counts: countVerdicts(rows.map((r) => r.verdict)), unusable: parsed.unusable, duplicates: parsed.duplicates };
}

// ---------------------------------------------------------------------------------------------------------------- assigning

export type Actor = { id: string; canOverride: boolean };
export type AssignOutcome = { assigned: number; moved: number; overridden: number; skipped: Record<string, number> };

export async function activeAgent(db: Db, agentId: string) {
  const a = await db.user.findUnique({ where: { id: agentId }, select: { id: true, name: true, role: true, agentStatus: true, onDuty: true } });
  return a && a.role === "AGENT" && a.agentStatus === "ACTIVE" ? a : null;
}

// Gives customers to one agent: new numbers (MANUAL), numbers taken from another agent when the person chose to move them (MOVED).
// Facts are re-read inside the transaction; the rules are in verdict.ts. The customer's owner is never changed.
export async function assignCustomers(
  db: PrismaClient,
  input: { actor: Actor; targetAgentId: string; customerIds: readonly string[]; moveElsewhere: boolean; overrideReason: string | null; now: Date; action?: string }
): Promise<AssignOutcome> {
  const { actor, targetAgentId, now } = input;
  const ids = [...new Set(input.customerIds)];
  return db.$transaction(
    async (tx) => {
      const target = await activeAgent(tx, targetAgentId);
      if (!target) throw new Error("Choose an active agent.");
      const verdicts = await checkCustomers(tx, ids, targetAgentId, now);
      const customers = await tx.customer.findMany({ where: { id: { in: ids } }, select: { id: true, segment: true, currentStatusKey: true } });
      const cat = new Map(customers.map((c) => [c.id, categorizeCustomer(c)]));
      const assignDate = todayDbDate(now);
      const skipped: Record<string, number> = {};
      const creates: Prisma.DailyAssignmentCreateManyInput[] = [];
      const moveIds: string[] = [];
      let overridden = 0;
      for (const id of ids) {
        const v = verdicts.get(id);
        if (!v) { skipped.UNKNOWN = (skipped.UNKNOWN ?? 0) + 1; continue; }
        const d = decide(v, { canOverride: actor.canOverride, overrideReason: input.overrideReason, moveElsewhere: input.moveElsewhere });
        if (d.action === "SKIP") { skipped[d.why] = (skipped[d.why] ?? 0) + 1; continue; }
        if (d.override) overridden++;
        const base = { customerId: id, agentId: targetAgentId, assignDate, leadCategory: cat.get(id) ?? "OTHER_ELIGIBLE", status: "PENDING", assignedById: actor.id, overrideReason: d.override ? input.overrideReason!.trim() : null };
        if (d.action === "MOVE") { moveIds.push(id); creates.push({ ...base, source: "MOVED", movedFromAgentId: v.elsewhere!.agentId }); }
        else creates.push({ ...base, source: "MANUAL" });
      }
      if (moveIds.length > 0) await tx.dailyAssignment.updateMany({ where: { customerId: { in: moveIds }, status: "PENDING" }, data: { status: "CANCELLED", endReason: "MOVED", endedAt: now } });
      for (const part of chunksOf(creates, 1000)) await tx.dailyAssignment.createMany({ data: part });
      const result: AssignOutcome = { assigned: creates.length - moveIds.length, moved: moveIds.length, overridden, skipped };
      await writeAudit(tx, {
        actorId: actor.id, action: input.action ?? "ASSIGNMENT_MANUAL", targetType: "User", targetId: targetAgentId,
        after: { ...result, requested: ids.length, agentName: target.name },
        metadata: { customerIds: creates.map((c) => c.customerId).slice(0, 500), overrideReason: overridden > 0 ? input.overrideReason : null },
      });
      return result;
    },
    { timeout: 120_000, maxWait: 20_000 }
  );
}

export type MoveScope = "ALL" | "TODAY" | "CARRIED";
export type MovePreview = { total: number; today: number; carried: number };

export async function countRemaining(db: Db, agentId: string, now: Date): Promise<MovePreview> {
  const day = todayDbDate(now);
  const [today, carried] = await Promise.all([
    db.dailyAssignment.count({ where: { agentId, status: "PENDING", assignDate: day } }),
    db.dailyAssignment.count({ where: { agentId, status: "PENDING", assignDate: { lt: day } } }),
  ]);
  return { total: today + carried, today, carried };
}

// Moves one agent's remaining (still open) numbers to another. The source may be a deactivated agent. A number the rules refuse
// stays where it is (the Owner may override the refusals that can be overridden).
export async function moveRemaining(
  db: PrismaClient,
  input: { actor: Actor; fromAgentId: string; toAgentId: string; scope: MoveScope; limit: number | null; overrideReason: string | null; now: Date }
): Promise<AssignOutcome & { requested: number }> {
  const { actor, now } = input;
  if (input.fromAgentId === input.toAgentId) throw new Error("Choose two different agents.");
  return db.$transaction(
    async (tx) => {
      const [target, from] = await Promise.all([activeAgent(tx, input.toAgentId), tx.user.findUnique({ where: { id: input.fromAgentId }, select: { id: true, name: true, role: true } })]);
      if (!target) throw new Error("Choose an active agent to receive the numbers.");
      if (!from || from.role !== "AGENT") throw new Error("The agent to take numbers from was not found.");
      const day = todayDbDate(now);
      const rows = await tx.dailyAssignment.findMany({
        where: { agentId: input.fromAgentId, status: "PENDING", ...(input.scope === "TODAY" ? { assignDate: day } : input.scope === "CARRIED" ? { assignDate: { lt: day } } : {}) },
        orderBy: [{ assignDate: "asc" }, { id: "asc" }],
        take: Math.min(input.limit ?? 1000, 1000),
        select: { id: true, customerId: true, assignDate: true, leadCategory: true },
      });
      const verdicts = await checkCustomers(tx, rows.map((r) => r.customerId), input.toAgentId, now);
      const skipped: Record<string, number> = {};
      const moving: typeof rows = [];
      let overridden = 0;
      for (const r of rows) {
        const v = verdicts.get(r.customerId);
        if (!v) { skipped.UNKNOWN = (skipped.UNKNOWN ?? 0) + 1; continue; }
        const d = decide(v, { canOverride: actor.canOverride, overrideReason: input.overrideReason, moveElsewhere: true });
        if (d.action === "SKIP") { skipped[d.why] = (skipped[d.why] ?? 0) + 1; continue; }
        if (d.override) overridden++;
        moving.push(r);
      }
      if (moving.length > 0) {
        await tx.dailyAssignment.updateMany({ where: { id: { in: moving.map((r) => r.id) }, status: "PENDING" }, data: { status: "CANCELLED", endReason: "MOVED", endedAt: now } });
        for (const part of chunksOf(moving, 1000)) {
          await tx.dailyAssignment.createMany({
            data: part.map((r) => ({
              customerId: r.customerId, agentId: input.toAgentId, assignDate: r.assignDate, leadCategory: r.leadCategory, status: "PENDING", source: "MOVED",
              assignedById: actor.id, movedFromAgentId: input.fromAgentId, overrideReason: null,
            })),
          });
        }
      }
      const result = { assigned: 0, moved: moving.length, overridden, skipped, requested: rows.length };
      await writeAudit(tx, {
        actorId: actor.id, action: "ASSIGNMENT_MOVED", targetType: "User", targetId: input.toAgentId,
        before: { fromAgentId: input.fromAgentId, fromName: from.name }, after: { ...result, toName: target.name, scope: input.scope },
        metadata: { customerIds: moving.map((r) => r.customerId).slice(0, 500), overrideReason: overridden > 0 ? input.overrideReason : null },
      });
      return result;
    },
    { timeout: 120_000, maxWait: 20_000 }
  );
}

// "Top up now": the daily run for ONE agent. The engine only fills what is missing, so pressing it twice changes nothing.
export async function topUpAgent(db: PrismaClient, agentId: string, actorId: string, now: Date): Promise<{ assigned: number } | { error: string }> {
  const agent = await db.user.findUnique({ where: { id: agentId }, select: { name: true, role: true, agentStatus: true, onDuty: true } });
  if (!agent || agent.role !== "AGENT") return { error: "Agent not found." };
  if (agent.agentStatus !== "ACTIVE") return { error: `${agent.name} is deactivated. Reactivate them first.` };
  if (!agent.onDuty) return { error: `${agent.name} is off duty. Put them on duty first: off-duty agents get no new numbers.` };
  const result = await db.$transaction((tx) => generateDailyAssignments(tx, now, { agentIds: [agentId], actorId }), { timeout: 120_000, maxWait: 20_000 });
  await writeAudit(db, { actorId, action: "TOP_UP_AGENT", targetType: "User", targetId: agentId, after: { assigned: result.assigned, date: result.date, agentName: agent.name } });
  return { assigned: result.assigned };
}

// Takes a number off an agent and back to the pool (nothing is deleted; the customer's owner is not changed).
export async function returnToPool(db: PrismaClient, customerId: string, actorId: string, now: Date): Promise<number> {
  return db.$transaction(async (tx) => {
    const r = await tx.dailyAssignment.updateMany({ where: { customerId, status: "PENDING" }, data: { status: "CANCELLED", endReason: "UNASSIGNED", endedAt: now } });
    await writeAudit(tx, { actorId, action: "UNASSIGN_CUSTOMER", targetType: "Customer", targetId: customerId, after: { returned: r.count } });
    return r.count;
  });
}

// ---------------------------------------------------------------------------------------------------------- what the screens read

// Was today's daily run pressed? (one audit entry per run, in the Karachi day)
export async function ranToday(db: Db, day: DateKey = todayDateKey()): Promise<boolean> {
  const { start, end } = karachiDayRange(day);
  return (await db.auditLog.count({ where: { action: "RUN_DAILY_ASSIGNMENT", createdAt: { gte: start, lt: end } } })) > 0;
}

// Active, on-duty agents with no new number dated today (the daily run skipped them, or ran before they were active).
export async function agentsWithoutNumbers(db: Db, day: DateKey = todayDateKey()): Promise<{ id: string; name: string }[]> {
  const agents = await db.user.findMany({ where: { role: "AGENT", agentStatus: "ACTIVE", onDuty: true }, select: { id: true, name: true }, orderBy: { name: "asc" } });
  if (agents.length === 0) return [];
  const given = await db.dailyAssignment.groupBy({ by: ["agentId"], where: { assignDate: dateKeyToDbDate(day), status: { in: ["PENDING", "COMPLETED"] }, agentId: { in: agents.map((a) => a.id) } }, _count: true });
  const has = new Set(given.map((g) => g.agentId));
  return agents.filter((a) => !has.has(a.id));
}

export type DayRow = {
  agentId: string; name: string; active: boolean; onDuty: boolean;
  assigned: number; newToday: number; carried: number; used: number; remaining: number; completed: number;
};

// One row per agent for a day. Assigned and Used come from the shared function (src/lib/team/agent-day-db.ts), so they match
// Team Analytics and the agent's own header. Completed = numbers whose call closed them that day. Remaining = open now (today), or
// assigned minus used (a past day).
export async function dailyTable(db: Db, day: DateKey): Promise<DayRow[]> {
  const { start, end } = karachiDayRange(day);
  const date = dateKeyToDbDate(day);
  const touched = await db.dailyAssignment.findMany({
    where: { OR: [{ assignDate: date }, { status: "COMPLETED", completedAt: { gte: start, lt: end } }] },
    select: { agentId: true }, distinct: ["agentId"],
  });
  const agents = await db.user.findMany({
    where: { role: "AGENT", OR: [{ agentStatus: "ACTIVE" }, { id: { in: touched.map((t) => t.agentId) } }] },
    select: { id: true, name: true, agentStatus: true, onDuty: true }, orderBy: { name: "asc" },
  });
  const ids = agents.map((a) => a.id);
  const [used, news, completed, pending] = await Promise.all([
    usedOfAssignedByAgent(db, ids, day),
    db.dailyAssignment.groupBy({ by: ["agentId"], where: { agentId: { in: ids }, assignDate: date, status: { in: ["PENDING", "COMPLETED"] } }, _count: true }),
    db.dailyAssignment.groupBy({ by: ["agentId"], where: { agentId: { in: ids }, status: "COMPLETED", completedAt: { gte: start, lt: end } }, _count: true }),
    db.dailyAssignment.groupBy({ by: ["agentId"], where: { agentId: { in: ids }, status: "PENDING", assignDate: { lte: date } }, _count: true }),
  ]);
  const n = (rows: { agentId: string; _count: number }[], id: string) => rows.find((r) => r.agentId === id)?._count ?? 0;
  const isToday = day === todayDateKey();
  return agents.map((a) => {
    const u = used.get(a.id) ?? { assigned: 0, used: 0 };
    const newToday = n(news, a.id);
    return {
      agentId: a.id, name: a.name, active: a.agentStatus === "ACTIVE", onDuty: a.onDuty,
      assigned: u.assigned, newToday, carried: Math.max(0, u.assigned - newToday), used: u.used,
      remaining: remainingFor({ isToday, pendingNow: n(pending, a.id), assigned: u.assigned, used: u.used }), completed: n(completed, a.id),
    };
  });
}

export type BannerData = { kind: "FAILED" | "NOT_RUN" | "MISSING_AGENTS"; tone: "red" | "amber"; text: string; details?: string; agents: { id: string; name: string }[] };

// The dashboard banner for the Owner and Manager (pure wording in labels.ts).
export async function bannerFor(db: Db, now: Date): Promise<BannerData | null> {
  const day = todayDateKey(now);
  const [lastFailure, lastRun, autoMode, runTime, dayInfo] = await Promise.all([
    db.auditLog.findFirst({ where: { action: "AUTO_ASSIGNMENT_FAILED" }, orderBy: { createdAt: "desc" }, select: { createdAt: true, metadata: true } }),
    db.auditLog.findFirst({ where: { action: "RUN_DAILY_ASSIGNMENT" }, orderBy: { createdAt: "desc" }, select: { createdAt: true } }),
    isSwitchOn("AUTO_ASSIGN_MODE", db),
    getSetting("ASSIGNMENT_RUN_TIME", db),
    agentDayForDisplay(db, day), // Sunday, and any holiday or closure entered on the agents' calendar
  ]);
  // A failure counts until a good run (automatic or by hand) happens after it.
  const failed = lastFailure && (!lastRun || lastFailure.createdAt > lastRun.createdAt) ? lastFailure : null;
  const message = failed && failed.metadata && typeof failed.metadata === "object" && !Array.isArray(failed.metadata) ? String((failed.metadata as Record<string, unknown>).message ?? "") : "";
  const working = dayInfo.working;
  const [run, without] = working ? await Promise.all([ranToday(db, day), agentsWithoutNumbers(db, day)]) : [true, []];
  const b = assignmentBanner({
    workingDay: working,
    runToday: run,
    agentsWithoutNumbers: without.map((a) => a.name),
    autoMode,
    overdue: isOverdue({ minutesNow: minutesSinceMidnightKarachi(now), runTime }),
    runTime,
    failure: failed ? { when: shortWhen(failed.createdAt, now), message } : null,
  });
  return b ? { ...b, agents: run ? without : [] } : null;
}
