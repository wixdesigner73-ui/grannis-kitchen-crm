// The agreed starting values for every disposition (requirements 5.1, decided 17 Oct) and the two outcomes that do
// not exist yet (Wrong Number, Complaint). Nothing here is written anywhere by itself: the Owner or Manager presses
// "apply the agreed defaults" after seeing each rule's old and new value, so rules they have edited are never
// overwritten silently. Pure.

import { EMPTY_RULE_FIELDS, RULE_FIELD_NAMES, type DispositionRule, type RuleFields } from "@/lib/rules/types";
import { TEAM_DISPOSITIONS } from "@/lib/team/dispositions";

const rule = (over: Partial<RuleFields>): RuleFields => ({ ...EMPTY_RULE_FIELDS, ...over });

export const AGREED_DEFAULTS: Record<string, RuleFields> = {
  // a sale is only a PENDING sale until the etaps order appears (T10); the old code still creates its order until then
  ORDERED: rule({ retryMode: "NONE", createsPendingSale: true, earnsCommission: true }),
  FOLLOW_UP: rule({ retryMode: "NONE", callbackRequired: true }),
  DETAILS_ON_WHATSAPP: rule({ retryMode: "FIXED_WORKING_DAYS", pauseWorkingDays: 3, pausesWhatsapp: true }),
  // no commission, no pending sale; no calls and no WhatsApp for 5 working days
  ORDER_FROM_WEBSITE: rule({ retryMode: "FIXED_WORKING_DAYS", pauseWorkingDays: 5, pausesWhatsapp: true }),
  ALREADY_USING: rule({ retryMode: "FIXED_WORKING_DAYS", pauseWorkingDays: 20 }),
  NO_ANSWER: rule({ retryMode: "NEXT_WORKING_DAY_OTHER_WINDOW", attemptsBeforeLongPause: 3, longPauseWorkingDays: 7 }),
  BUSY: rule({ retryMode: "SAME_DAY_LATER_OR_NEXT_DAY", retryAfterMinutes: 120 }),
  NOT_INTERESTED: rule({ retryMode: "FIXED_WORKING_DAYS", pauseWorkingDays: 60, reasonRequired: true }),
  DO_NOT_CALL_AGAIN: rule({ stopReason: "DONT_CALL_AGAIN", isFixedStop: true }),
  WRONG_NUMBER: rule({ stopReason: "WRONG_NUMBER", isFixedStop: true }),
  COMPLAINT: rule({ stopReason: "COMPLAINT", isFixedStop: true, noteRequired: true, pausesWhatsapp: true }),
  // T-TEAM: Power Off, Call Dropped During Conversation, Already Called (their rows are added by their own audited button)
  ...Object.fromEntries(TEAM_DISPOSITIONS.map((d) => [d.key, d.rule])),
};

// The two outcomes added by T9. They are created only when the Owner turns RULES_MODE ON (never by a migration),
// so the agents' screen does not change before then. Their old-style fields keep the old engine safe: the
// customer is blacklisted and not eligible, exactly like Do Not Call Again.
export const NEW_RULES: { key: string; label: string; description: string; sortOrder: number }[] = [
  { key: "WRONG_NUMBER", label: "Wrong Number / Not Reachable", description: "The number is wrong or cannot be reached. Goes to the Stop list; the manager can correct the number.", sortOrder: 10 },
  { key: "COMPLAINT", label: "Complaint / Issue with last order", description: "The customer complained. Goes to the Stop list for calls and WhatsApp until the manager clears it. A short note is required.", sortOrder: 11 },
];

export type RuleChange = { key: string; label: string; changes: Partial<Record<keyof RuleFields, { from: unknown; to: unknown }>> };

// For every rule that has agreed defaults: what would change. Rules that already match are listed as unchanged
// (empty `changes`). Keys with no agreed default (for example NEW) are not touched.
export function defaultsPreview(current: readonly DispositionRule[]): RuleChange[] {
  const out: RuleChange[] = [];
  for (const rule of current) {
    const target = AGREED_DEFAULTS[rule.key];
    if (!target) continue;
    const changes: RuleChange["changes"] = {};
    for (const field of RULE_FIELD_NAMES) {
      if (rule[field] !== target[field]) changes[field] = { from: rule[field], to: target[field] };
    }
    out.push({ key: rule.key, label: rule.label, changes });
  }
  return out;
}

export const hasChanges = (c: RuleChange) => Object.keys(c.changes).length > 0;
