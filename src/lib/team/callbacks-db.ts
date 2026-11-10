// All agents' open callbacks on one screen (T-TEAM A): overdue, today, upcoming, with an agent filter.
// "Unassigned" are callbacks whose customer has no assigned agent (they are invisible on any agent's own screen).

import type { Prisma } from "@/generated/prisma/client";
import { karachiDayRangeOf } from "@/lib/time";

type Db = Prisma.TransactionClient;

export const UNASSIGNED = "unassigned";

export type CallbackRow = {
  id: string;
  dueDate: Date;
  customerId: string;
  customerName: string;
  customerPhone: string;
  agentName: string | null;
  sourceCall: { id: string; outcomeKey: string } | null; // the call that created it, for "Correct disposition"
};

export type CallbackSections = {
  overdue: CallbackRow[];
  today: CallbackRow[];
  upcoming: CallbackRow[];
  counts: { overdue: number; today: number; upcoming: number };
};

const LIST_LIMIT = 300;

export async function openCallbacks(db: Db, filter: { agent?: string | null }, now: Date = new Date()): Promise<CallbackSections> {
  const { start, end } = karachiDayRangeOf(now);
  const agentWhere: Prisma.CallbackWhereInput = filter.agent === UNASSIGNED ? { agentId: null } : filter.agent ? { agentId: filter.agent } : {};
  const base: Prisma.CallbackWhereInput = { completed: false, ...agentWhere };
  const select = { id: true, dueDate: true, customer: { select: { id: true, name: true, phone: true } }, agent: { select: { name: true } }, sourceCallLog: { select: { id: true, outcomeKey: true } } } as const;
  const shape = (rows: { id: string; dueDate: Date; customer: { id: string; name: string; phone: string }; agent: { name: string } | null; sourceCallLog: { id: string; outcomeKey: string } | null }[]): CallbackRow[] =>
    rows.map((r) => ({ id: r.id, dueDate: r.dueDate, customerId: r.customer.id, customerName: r.customer.name, customerPhone: r.customer.phone, agentName: r.agent?.name ?? null, sourceCall: r.sourceCallLog }));

  const where = {
    overdue: { ...base, dueDate: { lt: start } },
    today: { ...base, dueDate: { gte: start, lt: end } },
    upcoming: { ...base, dueDate: { gte: end } },
  };
  const [overdue, today, upcoming, nOverdue, nToday, nUpcoming] = await Promise.all([
    db.callback.findMany({ where: where.overdue, select, orderBy: { dueDate: "asc" }, take: LIST_LIMIT }),
    db.callback.findMany({ where: where.today, select, orderBy: { dueDate: "asc" }, take: LIST_LIMIT }),
    db.callback.findMany({ where: where.upcoming, select, orderBy: { dueDate: "asc" }, take: LIST_LIMIT }),
    db.callback.count({ where: where.overdue }),
    db.callback.count({ where: where.today }),
    db.callback.count({ where: where.upcoming }),
  ]);
  return { overdue: shape(overdue), today: shape(today), upcoming: shape(upcoming), counts: { overdue: nOverdue, today: nToday, upcoming: nUpcoming } };
}

export const CALLBACK_LIST_LIMIT = LIST_LIMIT;
