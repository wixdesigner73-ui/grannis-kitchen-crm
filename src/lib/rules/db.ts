// Database side of the disposition rules and the Stop list (docs/PLAN.md T9). Everything takes the Prisma client or a
// transaction. While both the old and the new rules overlap, the old columns on Customer (blacklisted, callingEligible)
// are kept in step with the Stop list, so the existing assignment engine and call screens keep honouring it.

import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { writeAudit } from "@/lib/audit";
import { AGREED_DEFAULTS } from "@/lib/rules/defaults";
import { activeKeyFor, planSwitchOn, type SwitchOnPlan } from "@/lib/rules/stop-list";
import { EMPTY_RULE_FIELDS, type DispositionRule, type RuleFields, type StopReason } from "@/lib/rules/types";

type Db = Prisma.TransactionClient;

export type StatusRuleRow = RuleFields & { key: string; label: string };

export function ruleFromRow(row: StatusRuleRow): DispositionRule {
  const fields = Object.fromEntries((Object.keys(EMPTY_RULE_FIELDS) as (keyof RuleFields)[]).map((k) => [k, row[k] ?? EMPTY_RULE_FIELDS[k]])) as RuleFields;
  return { key: row.key, label: row.label, ...fields };
}

// ---- Stop list ---------------------------------------------------------------------------------------------------------

// Adds an ACTIVE entry unless the customer already has one for this reason (then nothing changes). The old columns
// are set too, so the old screens and engine keep treating the customer as blocked.
export async function addToStopList(
  tx: Db,
  entry: { customerId: string; reason: StopReason; note: string | null; source: "DISPOSITION" | "MANAGER" | "WHATSAPP_REPLY" | "MIGRATED"; addedById: string | null; callLogId?: string | null }
): Promise<{ created: boolean; entryId: string }> {
  const activeKey = activeKeyFor(entry.customerId, entry.reason);
  const existing = await tx.stopListEntry.findUnique({ where: { activeKey }, select: { id: true } });
  await tx.customer.update({ where: { id: entry.customerId }, data: { blacklisted: true, callingEligible: false } });
  if (existing) return { created: false, entryId: existing.id };
  const created = await tx.stopListEntry.create({
    data: { customerId: entry.customerId, reason: entry.reason, note: entry.note, source: entry.source, addedById: entry.addedById, callLogId: entry.callLogId ?? null, activeKey },
  });
  return { created: true, entryId: created.id };
}

// Clears one entry (the manager's decision, with a written note). The customer comes off the old blacklist only when
// no other active entry remains; the next contact date is left as it was (they return to the normal rules).
export async function clearStopListEntry(tx: Db, entryId: string, actor: { id: string }, note: string): Promise<{ ok: boolean; customerId?: string; reason?: StopReason; stillBlocked?: boolean }> {
  const entry = await tx.stopListEntry.findUnique({ where: { id: entryId } });
  if (!entry || entry.clearedAt) return { ok: false };
  await tx.stopListEntry.update({ where: { id: entryId }, data: { clearedAt: new Date(), clearedById: actor.id, clearNote: note, activeKey: null } });
  const remaining = await tx.stopListEntry.count({ where: { customerId: entry.customerId, clearedAt: null } });
  if (remaining === 0) await tx.customer.update({ where: { id: entry.customerId }, data: { blacklisted: false, callingEligible: true } });
  return { ok: true, customerId: entry.customerId, reason: entry.reason, stillBlocked: remaining > 0 };
}

// ---- turning RULES_MODE on ----------------------------------------------------------------------------------------------

export type SwitchOnPreview = SwitchOnPlan & { blacklistedCustomers: number };

export async function previewSwitchOn(db: Db): Promise<SwitchOnPreview> {
  const [rules, blacklisted, active] = await Promise.all([
    db.statusRule.findMany({ select: { key: true } }),
    db.customer.findMany({ where: { blacklisted: true }, select: { id: true } }),
    db.stopListEntry.findMany({ where: { clearedAt: null, reason: "DONT_CALL_AGAIN" }, select: { customerId: true } }),
  ]);
  const plan = planSwitchOn({
    existingRuleKeys: rules.map((r) => r.key),
    blacklistedCustomerIds: blacklisted.map((c) => c.id),
    activeDontCallCustomerIds: active.map((a) => a.customerId),
  });
  return { ...plan, blacklistedCustomers: blacklisted.length };
}

// The one-time, audited step that goes with turning RULES_MODE on: add the two new rules and one Stop list entry per
// already-blacklisted customer. It only ADDS (nobody is unblocked, no rule is changed) and running it again adds
// nothing. The caller turns the switch itself on in the same transaction.
export async function applySwitchOnSync(tx: Db, actor: { id: string }): Promise<SwitchOnPreview> {
  const plan = await previewSwitchOn(tx);
  if (plan.rulesToInsert.length > 0) {
    await tx.statusRule.createMany({
      data: plan.rulesToInsert.map((r) => ({
        key: r.key, label: r.label, description: r.description, sortOrder: r.sortOrder,
        recontactDays: null, isBlacklist: true, isCallingEligible: false, // like Do Not Call Again for the old engine
        ...AGREED_DEFAULTS[r.key],
      })),
      skipDuplicates: true,
    });
  }
  for (let i = 0; i < plan.entriesToInsert.length; i += 1000) {
    await tx.stopListEntry.createMany({
      data: plan.entriesToInsert.slice(i, i + 1000).map((e) => ({ customerId: e.customerId, reason: e.reason, note: e.note, source: e.source, addedById: actor.id, activeKey: e.activeKey })),
      skipDuplicates: true,
    });
  }
  await writeAudit(tx, {
    actorId: actor.id, action: "RULES_SWITCH_ON_SYNC", targetType: "Setting", targetId: "RULES_MODE",
    metadata: { rulesInserted: plan.rulesToInsert.map((r) => r.key), stopListEntriesInserted: plan.entriesToInsert.length, alreadyThere: plan.alreadyThere },
  });
  return plan;
}

export type { PrismaClient };
