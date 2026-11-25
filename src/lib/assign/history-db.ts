// T-ASSIGN: one agent's full record over a period (Owner and Manager; any agent, current or deactivated). Read only.
// Calls, outcomes, sales (claimed and voided), revenue (claimed sales only), callbacks, assignments, and the old etaps calls linked
// to the agent through the confirmed call-agent names. The period is resolved exactly as on the dashboard (src/lib/date-range.ts).

import type { Prisma } from "@/generated/prisma/client";
import { formatKarachi, karachiDateKey, type DateKey } from "@/lib/time";
import { recordForExport, recordPage, RECORD_EXPORT_MAX } from "@/lib/assign/record-db";

type Db = Prisma.TransactionClient;
export type Period = { start: Date; end: Date };

export const HISTORY_SECTIONS = ["calls", "sales", "callbacks", "assignments", "imported"] as const;
export type HistorySection = (typeof HISTORY_SECTIONS)[number];
export const SECTION_LABELS: Record<HistorySection, string> = {
  calls: "Calls", sales: "Sales", callbacks: "Callbacks", assignments: "Assignments", imported: "Old etaps calls",
};
export const HISTORY_PAGE_SIZE = 50;

export type AgentSummary = {
  calls: number;
  outcomes: { key: string; label: string; n: number }[];
  sales: { claimed: number; claimedAmount: number; voided: number; voidedAmount: number };
  callbacks: { created: number; done: number; cancelled: number; open: number };
  assignments: { given: number; called: number; returned: number; moved: number };
  imported: { linked: boolean; total: number; connected: number; noAnswer: number; busy: number; first: Date | null; last: Date | null };
};

const callbackWhere = (agentId: string, p: Period): Prisma.CallbackWhereInput => ({ agentId, createdAt: { gte: p.start, lt: p.end } });

async function importedKeys(db: Db, agentId: string): Promise<string[]> {
  return (await db.callAgentAlias.findMany({ where: { userId: agentId, kind: "USER" }, select: { key: true } })).map((a) => a.key);
}

export async function agentSummary(db: Db, agentId: string, p: Period): Promise<AgentSummary> {
  const keys = await importedKeys(db, agentId);
  const dateGte = new Date(karachiDateKey(p.start) + "T00:00:00Z");
  const dateLt = new Date(karachiDateKey(new Date(p.end.getTime() - 1)) + "T00:00:00Z");
  const [outcomes, rules, sales, cbTotal, cbDone, cbCancelled, asg, imp, impRange] = await Promise.all([
    db.callLog.groupBy({ by: ["outcomeKey"], where: { agentId, recordedById: null, createdAt: { gte: p.start, lt: p.end } }, _count: true }),
    db.statusRule.findMany({ select: { key: true, label: true } }),
    db.callLog.findMany({ where: { agentId, outcomeKey: "ORDERED", createdAt: { gte: p.start, lt: p.end } }, select: { resultingOrder: { select: { totalAmount: true, voidedAt: true } } } }),
    db.callback.count({ where: callbackWhere(agentId, p) }),
    db.callback.count({ where: { ...callbackWhere(agentId, p), completed: true } }),
    db.callback.count({ where: { ...callbackWhere(agentId, p), cancelledAt: { not: null } } }),
    db.dailyAssignment.groupBy({ by: ["status", "endReason"], where: { agentId, assignDate: { gte: dateGte, lte: dateLt } }, _count: true }),
    keys.length > 0 ? db.importedCall.groupBy({ by: ["result"], where: { agentKey: { in: keys }, calledAt: { gte: p.start, lt: p.end } }, _count: true }) : Promise.resolve([]),
    keys.length > 0 ? db.importedCall.aggregate({ where: { agentKey: { in: keys }, calledAt: { gte: p.start, lt: p.end } }, _min: { calledAt: true }, _max: { calledAt: true } }) : Promise.resolve(null),
  ]);
  const label = new Map(rules.map((r) => [r.key, r.label]));
  const claimed = sales.filter((s) => s.resultingOrder && !s.resultingOrder.voidedAt);
  const voided = sales.filter((s) => s.resultingOrder?.voidedAt);
  const sum = (rows: typeof sales) => rows.reduce((a, s) => a + Number(s.resultingOrder?.totalAmount ?? 0), 0);
  const n = (status: string, f?: (r: { endReason: string | null }) => boolean) => asg.filter((a) => a.status === status && (!f || f(a))).reduce((s, a) => s + a._count, 0);
  const impN = (r: string) => imp.find((x) => x.result === r)?._count ?? 0;
  return {
    calls: outcomes.reduce((a, o) => a + o._count, 0),
    outcomes: outcomes.map((o) => ({ key: o.outcomeKey, label: label.get(o.outcomeKey) ?? o.outcomeKey, n: o._count })).sort((a, b) => b.n - a.n),
    sales: { claimed: claimed.length, claimedAmount: sum(claimed), voided: voided.length, voidedAmount: sum(voided) },
    callbacks: { created: cbTotal, done: cbDone, cancelled: cbCancelled, open: Math.max(0, cbTotal - cbDone - cbCancelled) },
    assignments: { given: asg.reduce((s, a) => s + a._count, 0), called: n("COMPLETED"), returned: n("CANCELLED", (r) => r.endReason !== "MOVED"), moved: n("CANCELLED", (r) => r.endReason === "MOVED") },
    imported: { linked: keys.length > 0, total: imp.reduce((a, x) => a + x._count, 0), connected: impN("CONNECTED"), noAnswer: impN("NO_ANSWER"), busy: impN("BUSY"), first: impRange?._min.calledAt ?? null, last: impRange?._max.calledAt ?? null },
  };
}

export type SectionTable = { columns: string[]; rows: string[][]; total: number };

const when = (d: Date | null) => (d ? formatKarachi(d) : "");
const money = (n: unknown) => Number(n ?? 0).toFixed(0);

// A page (or, for the CSV, up to `take` rows) of one section.
export async function agentSection(db: Db, agentId: string, p: Period, section: HistorySection, page: number, today: DateKey, take = HISTORY_PAGE_SIZE): Promise<SectionTable> {
  const skip = (Math.max(1, page) - 1) * take;
  const inPeriod = { gte: p.start, lt: p.end };
  if (section === "calls") {
    const where = { agentId, recordedById: null, createdAt: inPeriod };
    const [total, rows, rules] = await Promise.all([
      db.callLog.count({ where }),
      db.callLog.findMany({ where, orderBy: { createdAt: "desc" }, skip, take, select: { createdAt: true, outcomeKey: true, originalOutcomeKey: true, notes: true, customer: { select: { name: true, phone: true } } } }),
      db.statusRule.findMany({ select: { key: true, label: true } }),
    ]);
    const label = new Map(rules.map((r) => [r.key, r.label]));
    return { total, columns: ["When (Karachi)", "Customer", "Phone", "Outcome", "Corrected from", "Notes"], rows: rows.map((r) => [when(r.createdAt), r.customer.name, r.customer.phone, label.get(r.outcomeKey) ?? r.outcomeKey, r.originalOutcomeKey ? (label.get(r.originalOutcomeKey) ?? r.originalOutcomeKey) : "", (r.notes ?? "").slice(0, 300)]) };
  }
  if (section === "sales") {
    const where = { agentId, outcomeKey: "ORDERED", createdAt: inPeriod };
    const [total, rows] = await Promise.all([
      db.callLog.count({ where }),
      db.callLog.findMany({
        where, orderBy: { createdAt: "desc" }, skip, take,
        select: { createdAt: true, customer: { select: { name: true, phone: true } }, recordedBy: { select: { name: true } }, resultingOrder: { select: { totalAmount: true, voidedAt: true, voidReason: true, items: { select: { quantity: true, product: { select: { name: true } } } } } } },
      }),
    ]);
    return { total, columns: ["When (Karachi)", "Customer", "Phone", "Items", "Amount (Rs)", "Status", "Recorded by"], rows: rows.map((r) => [when(r.createdAt), r.customer.name, r.customer.phone, (r.resultingOrder?.items ?? []).map((i) => `${i.quantity} x ${i.product.name}`).join("; "), money(r.resultingOrder?.totalAmount), r.resultingOrder?.voidedAt ? `Voided${r.resultingOrder.voidReason ? `: ${r.resultingOrder.voidReason}` : ""}` : "Claimed", r.recordedBy?.name ?? ""]) };
  }
  if (section === "callbacks") {
    const where = callbackWhere(agentId, p);
    const [total, rows] = await Promise.all([
      db.callback.count({ where }),
      db.callback.findMany({ where, orderBy: { dueDate: "desc" }, skip, take, select: { dueDate: true, createdAt: true, completed: true, completedAt: true, cancelledAt: true, customer: { select: { name: true, phone: true } } } }),
    ]);
    return { total, columns: ["Due (Karachi)", "Customer", "Phone", "Status", "Set on"], rows: rows.map((r) => [when(r.dueDate), r.customer.name, r.customer.phone, r.cancelledAt ? "Cancelled" : r.completed ? "Done" : "Open", when(r.createdAt)]) };
  }
  if (section === "assignments") {
    const from = karachiDateKey(p.start);
    const to = karachiDateKey(new Date(p.end.getTime() - 1));
    const r = take > HISTORY_PAGE_SIZE ? await recordForExport(db, { agentId, from, to }, today) : await recordPage(db, { agentId, from, to }, page, today);
    return { total: r.total, columns: ["Date", "Customer", "Phone", "How assigned", "Status", "Assigned by"], rows: r.lines.map((l) => [l.assignDate, l.customerName, l.phone, l.carriedDays > 0 && l.how === "Carried forward" ? `${l.how} (${l.carriedDays} days)` : l.how, l.status, l.assignedBy]) };
  }
  const keys = await importedKeys(db, agentId);
  if (keys.length === 0) return { total: 0, columns: ["When (Karachi)", "Customer", "Phone", "Direction", "Result"], rows: [] };
  const where = { agentKey: { in: keys }, calledAt: inPeriod };
  const [total, rows] = await Promise.all([
    db.importedCall.count({ where }),
    db.importedCall.findMany({ where, orderBy: { calledAt: "desc" }, skip, take, select: { calledAt: true, direction: true, result: true, dropped: true, customer: { select: { name: true, phone: true } } } }),
  ]);
  return { total, columns: ["When (Karachi)", "Customer", "Phone", "Direction", "Result"], rows: rows.map((r) => [when(r.calledAt), r.customer.name, r.customer.phone, r.direction === "INBOUND" ? "Inbound" : "Outbound", `${r.result === "CONNECTED" ? "Connected" : r.result === "BUSY" ? "Busy" : "No answer"}${r.dropped ? " (dropped)" : ""}`]) };
}

export const EXPORT_MAX = RECORD_EXPORT_MAX;
