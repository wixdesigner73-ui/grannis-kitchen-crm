// The read-only list of blacklisted numbers (T-TEAM A): who, why, when, and which agent put them there. It works while
// RULES_MODE is OFF: the reason, date and agent then come from the call that blacklisted the customer. When the Stop list
// has an active entry for the customer, that entry is used instead. Customers blacklisted some other way (an import, a
// manual edit) show "not recorded". Nothing here changes any data.

import type { Prisma } from "@/generated/prisma/client";
import { STOP_REASON_LABELS } from "@/lib/rules/types";

type Db = Prisma.TransactionClient;

export const BLACKLIST_PAGE_SIZE = 50;

export type BlacklistedRow = {
  customerId: string;
  name: string;
  phone: string;
  reason: string; // plain words, or "Not recorded"
  at: Date | null;
  agentName: string | null;
  note: string | null;
};

export async function blacklistedCustomers(db: Db, opts: { q?: string; page: number }): Promise<{ total: number; rows: BlacklistedRow[] }> {
  const q = (opts.q ?? "").trim();
  const where: Prisma.CustomerWhereInput = {
    blacklisted: true,
    ...(q ? { OR: [{ name: { contains: q, mode: "insensitive" } }, { phone: { contains: q } }] } : {}),
  };
  const [total, customers] = await Promise.all([
    db.customer.count({ where }),
    db.customer.findMany({
      where,
      select: { id: true, name: true, phone: true, lastCallDate: true },
      orderBy: [{ lastCallDate: { sort: "desc", nulls: "last" } }, { name: "asc" }],
      skip: (Math.max(1, opts.page) - 1) * BLACKLIST_PAGE_SIZE,
      take: BLACKLIST_PAGE_SIZE,
    }),
  ]);
  const ids = customers.map((c) => c.id);
  if (ids.length === 0) return { total, rows: [] };

  const [entries, blockingRules] = await Promise.all([
    db.stopListEntry.findMany({ where: { customerId: { in: ids }, clearedAt: null }, orderBy: { addedAt: "desc" } }),
    db.statusRule.findMany({ where: { OR: [{ isBlacklist: true }, { stopReason: { not: null } }] }, select: { key: true, label: true } }),
  ]);
  const labelOf = new Map(blockingRules.map((r) => [r.key, r.label]));
  const logs = await db.callLog.findMany({
    where: { customerId: { in: ids }, outcomeKey: { in: [...labelOf.keys()] }, recordedById: null },
    orderBy: { createdAt: "desc" },
    select: { customerId: true, outcomeKey: true, createdAt: true, notes: true, agent: { select: { name: true } } },
  });
  const people = await db.user.findMany({ where: { id: { in: entries.map((e) => e.addedById).filter((x): x is string => !!x) } }, select: { id: true, name: true } });
  const personName = new Map(people.map((p) => [p.id, p.name]));

  const entryOf = new Map<string, (typeof entries)[number]>();
  for (const e of entries) if (!entryOf.has(e.customerId)) entryOf.set(e.customerId, e);
  const logOf = new Map<string, (typeof logs)[number]>();
  for (const l of logs) if (!logOf.has(l.customerId)) logOf.set(l.customerId, l);

  const rows = customers.map<BlacklistedRow>((c) => {
    const entry = entryOf.get(c.id);
    const log = logOf.get(c.id);
    if (entry) {
      return { customerId: c.id, name: c.name, phone: c.phone, reason: STOP_REASON_LABELS[entry.reason], at: entry.addedAt, agentName: entry.addedById ? (personName.get(entry.addedById) ?? null) : null, note: entry.note };
    }
    if (log) {
      return { customerId: c.id, name: c.name, phone: c.phone, reason: labelOf.get(log.outcomeKey) ?? log.outcomeKey, at: log.createdAt, agentName: log.agent.name, note: log.notes };
    }
    return { customerId: c.id, name: c.name, phone: c.phone, reason: "Not recorded", at: null, agentName: null, note: null };
  });
  return { total, rows };
}
