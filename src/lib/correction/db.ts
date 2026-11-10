// Database helpers shared by the two ways a call is corrected (T-CORRECT): the disposition correction and the
// "corrected to Ordered" sale. Everything takes a transaction.

import type { Prisma } from "@/generated/prisma/client";
import { writeAudit } from "@/lib/audit";
import { clearStopListEntry } from "@/lib/rules/db";
import { isSwitchOn } from "@/lib/settings/store";

type Db = Prisma.TransactionClient;

// The Stop list entry the wrong disposition created (rules mode) is cleared, with the written reason. Audited.
export async function clearCallStopEntry(tx: Db, call: { id: string; customerId: string }, actor: { id: string }, note: string): Promise<string | null> {
  const entry = await tx.stopListEntry.findFirst({ where: { callLogId: call.id, clearedAt: null }, select: { id: true, reason: true } });
  if (!entry) return null;
  const cleared = await clearStopListEntry(tx, entry.id, actor, `Call disposition corrected: ${note}`);
  if (!cleared.ok) return null;
  await writeAudit(tx, {
    actorId: actor.id, action: "STOPLIST_CLEARED", targetType: "StopListEntry", targetId: entry.id,
    before: { customerId: call.customerId, reason: entry.reason }, after: { clearNote: note }, metadata: { source: "CALL_CORRECTION", callLogId: call.id },
  });
  return entry.id;
}

// Of these customers, the ids of each one's latest call. A correction changes the customer only for the latest call.
export async function latestCallIdOf(db: Db | { callLog: Db["callLog"] }, customerIds: readonly string[]): Promise<Set<string>> {
  if (customerIds.length === 0) return new Set();
  const rows = await db.callLog.findMany({
    where: { customerId: { in: [...customerIds] } },
    distinct: ["customerId"],
    orderBy: [{ customerId: "asc" }, { createdAt: "desc" }, { id: "desc" }],
    select: { id: true },
  });
  return new Set(rows.map((r) => r.id));
}

export type CorrectionStatusOption = { key: string; label: string; callbackRequired?: boolean; reasonRequired?: boolean };

// The dispositions a manager may correct to. "Needs a reason" and "needs a callback date" come from the new rules, so they are
// only offered while RULES_MODE is ON; with it OFF the old behaviour applies (only a Follow Up asks for a date).
export async function correctionStatuses(db: Db): Promise<CorrectionStatusOption[]> {
  const [rulesOn, rows] = await Promise.all([
    isSwitchOn("RULES_MODE", db),
    db.statusRule.findMany({ orderBy: { sortOrder: "asc" }, select: { key: true, label: true, callbackRequired: true, reasonRequired: true } }),
  ]);
  return rows.map((r) => (rulesOn ? r : { key: r.key, label: r.label }));
}
