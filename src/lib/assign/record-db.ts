// T-ASSIGN: the assigned-numbers record. One line per assignment ever made, searchable, with how it was made and by whom.
// Read only. Older rows (made before the "source" column) are labelled from the audit log: an older manual assignment shows as
// manual, and a daily-run row shows who pressed the button that day.

import type { Prisma } from "@/generated/prisma/client";
import { dateKeyToDbDate, karachiDateKey, karachiDayRange, type DateKey } from "@/lib/time";
import { normalizePhone } from "@/lib/phone";
import { howAssigned, statusLabel } from "@/lib/assign/labels";

type Db = Prisma.TransactionClient;

export const RECORD_PAGE_SIZE = 100;
export const RECORD_EXPORT_MAX = 50_000;

export const RECORD_STATUSES = ["all", "pending", "called", "returned", "moved"] as const;
export type RecordStatus = (typeof RECORD_STATUSES)[number];

export type RecordFilters = { agentId?: string; from?: DateKey; to?: DateKey; status?: RecordStatus; q?: string };

export type RecordLine = {
  id: string; assignDate: DateKey; phone: string; customerId: string; customerName: string; agent: string; how: string; carriedDays: number;
  status: string; assignedBy: string; movedFrom: string | null; override: string | null; endedAt: Date | null; completedAt: Date | null;
};

function whereOf(f: RecordFilters): Prisma.DailyAssignmentWhereInput {
  const and: Prisma.DailyAssignmentWhereInput[] = [];
  if (f.agentId) and.push({ agentId: f.agentId });
  if (f.from || f.to) and.push({ assignDate: { ...(f.from ? { gte: dateKeyToDbDate(f.from) } : {}), ...(f.to ? { lte: dateKeyToDbDate(f.to) } : {}) } });
  if (f.status === "pending") and.push({ status: "PENDING" });
  if (f.status === "called") and.push({ status: "COMPLETED" });
  if (f.status === "moved") and.push({ status: "CANCELLED", endReason: "MOVED" });
  if (f.status === "returned") and.push({ status: "CANCELLED", OR: [{ endReason: null }, { endReason: { not: "MOVED" } }] });
  const q = (f.q ?? "").trim().slice(0, 60);
  if (q) {
    const p = normalizePhone(q);
    const digits = q.replace(/\D/g, "");
    and.push({
      customer: p.status === "VALID"
        ? { OR: [{ phoneE164: p.e164 }, { phone: p.local }] }
        : digits.length >= 4 ? { phone: { contains: digits.slice(-7) } } : { name: { contains: q, mode: "insensitive" } },
    });
  }
  return and.length > 0 ? { AND: and } : {};
}

const select = {
  id: true, assignDate: true, status: true, endReason: true, completedAt: true, endedAt: true, source: true, overrideReason: true, customerId: true, createdAt: true,
  customer: { select: { name: true, phone: true } }, agent: { select: { name: true } }, assignedBy: { select: { name: true } }, movedFromAgent: { select: { name: true } },
} as const;

type Row = Prisma.DailyAssignmentGetPayload<{ select: typeof select }>;

async function label(db: Db, rows: Row[], today: DateKey): Promise<RecordLine[]> {
  // older rows: who pressed the daily run that day, and manual assignments made before the source column existed
  const older = rows.filter((r) => r.source === null);
  const runner = new Map<DateKey, string>();
  const manualKeys = new Set<string>();
  if (older.length > 0) {
    const min = older.reduce((m, r) => (r.createdAt < m ? r.createdAt : m), older[0].createdAt);
    const max = older.reduce((m, r) => (r.createdAt > m ? r.createdAt : m), older[0].createdAt);
    const audits = await db.auditLog.findMany({
      where: { action: { in: ["RUN_DAILY_ASSIGNMENT", "ASSIGN_CUSTOMER", "BULK_ASSIGN_CUSTOMERS"] }, createdAt: { gte: karachiDayRange(karachiDateKey(min)).start, lt: karachiDayRange(karachiDateKey(max)).end } },
      select: { action: true, targetId: true, metadata: true, createdAt: true, actor: { select: { name: true } } },
    });
    for (const a of audits) {
      const day = karachiDateKey(a.createdAt);
      if (a.action === "RUN_DAILY_ASSIGNMENT") { if (!runner.has(day) && a.actor) runner.set(day, a.actor.name); continue; }
      const ids = a.action === "ASSIGN_CUSTOMER" ? [a.targetId] : ((a.metadata as { customerIds?: string[] } | null)?.customerIds ?? []);
      for (const id of ids) if (id) manualKeys.add(`${id}|${day}`);
    }
  }
  return rows.map((r) => {
    const assignDay = karachiDateKey(r.assignDate);
    const createdDay = karachiDateKey(r.createdAt);
    const olderManual = r.source === null && manualKeys.has(`${r.customerId}|${createdDay}`);
    const h = howAssigned({ source: r.source, olderManual, assignDay, status: r.status, endReason: r.endReason, completedDay: r.completedAt ? karachiDateKey(r.completedAt) : null, today });
    const by = r.assignedBy?.name ?? (r.source === null && !olderManual ? (runner.get(createdDay) ?? "daily run") : olderManual ? "an Owner (older record)" : "daily run");
    return {
      id: r.id, assignDate: assignDay, phone: r.customer.phone, customerId: r.customerId, customerName: r.customer.name, agent: r.agent.name,
      how: h.label, carriedDays: h.carriedDays, status: statusLabel(r.status, r.endReason), assignedBy: by, movedFrom: r.movedFromAgent?.name ?? null,
      override: r.overrideReason, endedAt: r.endedAt, completedAt: r.completedAt,
    };
  });
}

export async function recordPage(db: Db, f: RecordFilters, page: number, today: DateKey): Promise<{ total: number; lines: RecordLine[] }> {
  const where = whereOf(f);
  const [total, rows] = await Promise.all([
    db.dailyAssignment.count({ where }),
    db.dailyAssignment.findMany({ where, orderBy: [{ assignDate: "desc" }, { createdAt: "desc" }, { id: "asc" }], skip: (Math.max(1, page) - 1) * RECORD_PAGE_SIZE, take: RECORD_PAGE_SIZE, select }),
  ]);
  return { total, lines: await label(db, rows, today) };
}

export async function recordForExport(db: Db, f: RecordFilters, today: DateKey): Promise<{ total: number; lines: RecordLine[] }> {
  const where = whereOf(f);
  const total = await db.dailyAssignment.count({ where });
  const lines: RecordLine[] = [];
  for (let skip = 0; skip < Math.min(total, RECORD_EXPORT_MAX); skip += 5000) {
    const rows = await db.dailyAssignment.findMany({ where, orderBy: [{ assignDate: "desc" }, { createdAt: "desc" }, { id: "asc" }], skip, take: 5000, select });
    lines.push(...(await label(db, rows, today)));
  }
  return { total, lines };
}

export const csvCell = (v: unknown): string => {
  let s = v === null || v === undefined ? "" : v instanceof Date ? v.toISOString() : String(v);
  // a cell that starts like a formula is made harmless in a spreadsheet
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const csvRow = (cells: readonly unknown[]) => cells.map(csvCell).join(",");
