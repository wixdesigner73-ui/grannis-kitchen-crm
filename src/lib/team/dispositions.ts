// The three dispositions added by T-TEAM (Power Off, Call Dropped During Conversation, Already Called). Nothing here is
// written by itself: the Owner or Manager presses "Add the three new dispositions" on the Disposition rules page, sees the
// preview, and the rows are inserted by an audited action (never by a migration). Rows that already exist are never touched.
//
// While RULES_MODE is OFF the old engine only knows "days until the next contact", so each new row copies the old-style
// values of the closest existing status (Power Off = No Answer, Call Dropped = Busy). The new rule fields (src/lib/rules)
// are filled in as well, so they apply as soon as the rules are switched on. Pure.

import { EMPTY_RULE_FIELDS, type RuleFields } from "@/lib/rules/types";

// Outcomes that count as "no answer" in reports and counts (the dashboard, the agent analytics).
export const NO_ANSWER_KEYS: readonly string[] = ["NO_ANSWER", "POWER_OFF"];
export const isNoAnswerKey = (key: string) => NO_ANSWER_KEYS.includes(key);

type OldStyle = { recontactDays: number | null; isCallingEligible: boolean; isBlacklist: boolean };

export type TeamDisposition = {
  key: string;
  label: string;
  description: string;
  sortOrder: number;
  // The existing status whose old-style values are copied while RULES_MODE is OFF (null = use `fallback`).
  behavesLike: "NO_ANSWER" | "BUSY" | null;
  fallback: OldStyle; // used when the status to copy does not exist, or behavesLike is null
  rule: RuleFields; // the new rule fields (used from RULES_MODE ON)
};

export const TEAM_DISPOSITIONS: readonly TeamDisposition[] = [
  {
    key: "POWER_OFF",
    label: "Power Off",
    description: "The phone is switched off. Counts as no answer: retry on the next working day in a different time window; it counts toward the 3-no-answer pause.",
    sortOrder: 12,
    behavesLike: "NO_ANSWER",
    fallback: { recontactDays: 7, isCallingEligible: true, isBlacklist: false },
    rule: { ...EMPTY_RULE_FIELDS, retryMode: "NEXT_WORKING_DAY_OTHER_WINDOW", attemptsBeforeLongPause: 3, longPauseWorkingDays: 7 },
  },
  {
    key: "CALL_DROPPED",
    label: "Call Dropped During Conversation",
    description: "The call was cut while talking. Counts as connected: retry about 30 minutes later the same day, otherwise the next working day.",
    sortOrder: 13,
    behavesLike: "BUSY",
    fallback: { recontactDays: 3, isCallingEligible: true, isBlacklist: false },
    rule: { ...EMPTY_RULE_FIELDS, retryMode: "SAME_DAY_LATER_OR_NEXT_DAY", retryAfterMinutes: 30 },
  },
  {
    key: "ALREADY_CALLED",
    label: "Already Called",
    description: "Another agent or an earlier call already spoke to this customer. Not on the Stop list: no call for 3 working days.",
    sortOrder: 14,
    behavesLike: null,
    fallback: { recontactDays: 3, isCallingEligible: true, isBlacklist: false },
    rule: { ...EMPTY_RULE_FIELDS, retryMode: "FIXED_WORKING_DAYS", pauseWorkingDays: 3 },
  },
];

export const TEAM_DISPOSITION_KEYS: readonly string[] = TEAM_DISPOSITIONS.map((d) => d.key);

export type ExistingStatus = { key: string } & OldStyle;

export type NewStatusRow = { key: string; label: string; description: string; sortOrder: number } & OldStyle & RuleFields;

export type TeamDispositionPlan = { toInsert: NewStatusRow[]; alreadyThere: string[] };

// What the button would do: insert the rows that are missing, report the ones that exist (untouched).
export function planTeamDispositions(existing: readonly ExistingStatus[]): TeamDispositionPlan {
  const byKey = new Map(existing.map((s) => [s.key, s]));
  const plan: TeamDispositionPlan = { toInsert: [], alreadyThere: [] };
  for (const d of TEAM_DISPOSITIONS) {
    if (byKey.has(d.key)) {
      plan.alreadyThere.push(d.key);
      continue;
    }
    const reference = d.behavesLike ? byKey.get(d.behavesLike) : undefined;
    const old: OldStyle = reference
      ? { recontactDays: reference.recontactDays, isCallingEligible: reference.isCallingEligible, isBlacklist: reference.isBlacklist }
      : d.fallback;
    plan.toInsert.push({ key: d.key, label: d.label, description: d.description, sortOrder: d.sortOrder, ...old, ...d.rule });
  }
  return plan;
}
