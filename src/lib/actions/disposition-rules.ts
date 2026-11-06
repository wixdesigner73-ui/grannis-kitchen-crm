"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/dal";
import { writeAudit } from "@/lib/audit";
import { AGREED_DEFAULTS, defaultsPreview, hasChanges } from "@/lib/rules/defaults";
import { applySwitchOnSync, previewSwitchOn, ruleFromRow } from "@/lib/rules/db";
import { defaultsHash, switchHash } from "@/lib/rules/hashes";
import { RETRY_MODES, RULE_FIELD_NAMES, type RuleFields } from "@/lib/rules/types";
import { isSwitchOn, setSetting } from "@/lib/settings/store";
import { planTeamDispositions } from "@/lib/team/dispositions";
import { teamDispositionsHash } from "@/lib/team/dispositions-hash";
import { idField } from "@/lib/validation";

export type RuleState = { error?: string; success?: string } | undefined;

const intOrNull = (raw: FormDataEntryValue | null, label: string, max: number): { ok: true; value: number | null } | { ok: false; error: string } => {
  if (raw === null || (typeof raw === "string" && raw.trim() === "")) return { ok: true, value: null };
  const n = typeof raw === "string" && /^\d{1,5}$/.test(raw.trim()) ? Number(raw.trim()) : NaN;
  if (!Number.isInteger(n) || n < 0 || n > max) return { ok: false, error: `${label} must be a whole number from 0 to ${max}.` };
  return { ok: true, value: n };
};

// Changes one disposition rule (Owner and Manager). It applies to FUTURE calls only. The three fixed outcomes (Don't Call
// Again, Wrong Number, Complaint) always go to the Stop list and cannot be given a pause: the server ignores any pause
// or retry value sent for them.
export async function saveDispositionRule(_state: RuleState, formData: FormData): Promise<RuleState> {
  const session = await requirePermission("settings.rules");

  const id = idField(formData.get("id"), "Rule");
  if (!id.ok) return { error: "Unknown rule." };
  const row = await prisma.statusRule.findUnique({ where: { id: id.value as string } });
  if (!row) return { error: "Unknown rule." };
  const before = ruleFromRow(row);

  const checkbox = (name: string) => formData.get(name) === "on";
  let next: RuleFields;
  if (row.isFixedStop) {
    next = { ...before, noteRequired: checkbox("noteRequired"), pausesWhatsapp: checkbox("pausesWhatsapp") };
  } else {
    const mode = formData.get("retryMode");
    if (mode !== "" && mode !== null && !(RETRY_MODES as readonly string[]).includes(String(mode))) return { error: "Choose how the customer comes back." };
    const retryAfter = intOrNull(formData.get("retryAfterMinutes"), "Minutes before a retry", 1440);
    const pause = intOrNull(formData.get("pauseWorkingDays"), "Pause in working days", 365);
    const attempts = intOrNull(formData.get("attemptsBeforeLongPause"), "Attempts before the longer pause", 20);
    const longPause = intOrNull(formData.get("longPauseWorkingDays"), "Longer pause in working days", 365);
    for (const r of [retryAfter, pause, attempts, longPause]) if (!r.ok) return { error: r.error };
    const retryMode = mode ? (mode as RuleFields["retryMode"]) : null;
    if (retryMode === "FIXED_WORKING_DAYS" && (pause as { value: number | null }).value === null) return { error: "Type the pause in working days." };
    next = {
      ...before,
      retryMode,
      retryAfterMinutes: (retryAfter as { value: number | null }).value,
      pauseWorkingDays: (pause as { value: number | null }).value,
      attemptsBeforeLongPause: (attempts as { value: number | null }).value,
      longPauseWorkingDays: (longPause as { value: number | null }).value,
      noteRequired: checkbox("noteRequired"),
      reasonRequired: checkbox("reasonRequired"),
      callbackRequired: checkbox("callbackRequired"),
      pausesWhatsapp: checkbox("pausesWhatsapp"),
    };
  }

  const changes: Record<string, { from: unknown; to: unknown }> = {};
  for (const field of RULE_FIELD_NAMES) if (before[field] !== next[field]) changes[field] = { from: before[field], to: next[field] };
  if (Object.keys(changes).length === 0) return { success: "Nothing changed." };

  await prisma.$transaction(async (tx) => {
    await tx.statusRule.update({ where: { id: row.id }, data: Object.fromEntries(Object.entries(changes).map(([k, v]) => [k, v.to])) });
    await writeAudit(tx, {
      actorId: session.user.id, action: "DISPOSITION_RULE_CHANGED", targetType: "StatusRule", targetId: row.key,
      before: Object.fromEntries(Object.entries(changes).map(([k, v]) => [k, v.from])), after: Object.fromEntries(Object.entries(changes).map(([k, v]) => [k, v.to])),
    });
  });
  revalidatePath("/admin/disposition-rules");
  return { success: `${row.label} saved. It applies to calls from now on.` };
}

// Writes the agreed defaults into every rule that differs, but only if the rules still look the way they did when the
// person read the preview (the hash), so nothing is overwritten unseen.
export async function applyAgreedDefaultsAction(_state: RuleState, formData: FormData): Promise<RuleState> {
  const session = await requirePermission("settings.rules");
  const rows = await prisma.statusRule.findMany({ orderBy: { sortOrder: "asc" } }); // same order as the page, or the preview hash would differ
  const preview = defaultsPreview(rows.map(ruleFromRow));
  if (formData.get("previewHash") !== defaultsHash(preview)) return { error: "The rules changed since you looked at the preview. Reload the page and check again." };
  const changed = preview.filter(hasChanges);
  if (changed.length === 0) return { success: "Every rule already has the agreed values." };

  await prisma.$transaction(async (tx) => {
    for (const c of changed) {
      await tx.statusRule.update({ where: { key: c.key }, data: { ...AGREED_DEFAULTS[c.key] } });
      await writeAudit(tx, {
        actorId: session.user.id, action: "DISPOSITION_DEFAULTS_APPLIED", targetType: "StatusRule", targetId: c.key,
        before: Object.fromEntries(Object.entries(c.changes).map(([k, v]) => [k, v?.from])), after: Object.fromEntries(Object.entries(c.changes).map(([k, v]) => [k, v?.to])),
      });
    }
  });
  revalidatePath("/admin/disposition-rules");
  redirect(`/admin/disposition-rules?notice=defaults&n=${changed.length}`);
}

// Turns RULES_MODE on (Owner only): first the one-time sync (two new rules, a Stop list entry for every blacklisted
// customer), then the switch, in one transaction. Safe to run twice. The Owner has seen the counts on the screen first.
export async function turnOnRulesAction(_state: RuleState, formData: FormData): Promise<RuleState> {
  const session = await requirePermission("switches.manage");
  if (await isSwitchOn("RULES_MODE", prisma)) return { success: "The new rules are already on." };

  const preview = await previewSwitchOn(prisma);
  if (formData.get("previewHash") !== switchHash(preview)) return { error: "The numbers changed since you looked at the preview. Reload the page and check again." };

  const result = await prisma.$transaction(
    async (tx) => {
      const synced = await applySwitchOnSync(tx, { id: session.user.id });
      await setSetting("RULES_MODE", true, { id: session.user.id }, tx);
      return synced;
    },
    { timeout: 120_000, maxWait: 20_000 }
  );
  revalidatePath("/admin/disposition-rules");
  redirect(`/admin/disposition-rules?notice=on&rules=${result.rulesToInsert.length}&entries=${result.entriesToInsert.length}`);
}

// Adds Power Off, Call Dropped During Conversation and Already Called (T-TEAM C), after the person has seen what will be added.
// Only the rows that are missing are inserted; an existing row is never touched. They work with the new rules OFF (they copy
// the old-style values of No Answer and Busy) and are in the agreed defaults for when the rules are ON. Each row is audited.
export async function addTeamDispositionsAction(_state: RuleState, formData: FormData): Promise<RuleState> {
  const session = await requirePermission("settings.rules");
  const existing = await prisma.statusRule.findMany({ select: { key: true, recontactDays: true, isCallingEligible: true, isBlacklist: true } });
  const plan = planTeamDispositions(existing);
  if (formData.get("previewHash") !== teamDispositionsHash(plan)) return { error: "The rules changed since you looked at the preview. Reload the page and check again." };
  if (plan.toInsert.length === 0) return { success: "The three new dispositions are already there." };

  await prisma.$transaction(async (tx) => {
    for (const row of plan.toInsert) {
      await tx.statusRule.create({ data: row });
      await writeAudit(tx, {
        actorId: session.user.id, action: "DISPOSITION_RULE_ADDED", targetType: "StatusRule", targetId: row.key,
        after: { label: row.label, recontactDays: row.recontactDays, isCallingEligible: row.isCallingEligible, retryMode: row.retryMode, retryAfterMinutes: row.retryAfterMinutes, pauseWorkingDays: row.pauseWorkingDays },
      });
    }
  });
  revalidatePath("/admin/disposition-rules");
  revalidatePath("/agent");
  redirect(`/admin/disposition-rules?notice=team&n=${plan.toInsert.length}`);
}
