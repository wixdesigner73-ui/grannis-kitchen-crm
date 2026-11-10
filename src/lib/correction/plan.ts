// Correcting a call that an agent logged with the wrong disposition (T-CORRECT). Pure rules: what is allowed, and what the
// customer's state becomes "as if the corrected disposition had been chosen at the original call time". The database work
// is in src/lib/correction/db.ts and src/lib/actions/correction.ts.

import { computeNextContactDate } from "@/lib/calling";
import { applyDisposition } from "@/lib/rules/apply-disposition";
import type { CallResult, DispositionRule, StopReason } from "@/lib/rules/types";
import type { DateKey } from "@/lib/time";
import type { CalendarData } from "@/lib/calendar";

export const MIN_CORRECTION_NOTE_LENGTH = 5;
export const ORDERED_KEY = "ORDERED";

export type OldRuleFields = { recontactDays: number | null; isCallingEligible: boolean; isBlacklist: boolean };

export function checkCorrectionNote(note: string | null | undefined): { ok: true; note: string } | { ok: false; error: string } {
  const trimmed = (note ?? "").trim();
  if (trimmed.length < MIN_CORRECTION_NOTE_LENGTH) return { ok: false, error: `Write the reason for the correction (at least ${MIN_CORRECTION_NOTE_LENGTH} characters).` };
  return { ok: true, note: trimmed };
}

export type CorrectionCheck = {
  oldKey: string;
  newKey: string;
  note: string | null | undefined;
  hasLiveOrder: boolean; // the call has a linked order that is not voided
  voidConfirmed: boolean; // the extra tick box
};

// What a correction needs before anything is touched. "Corrected to Ordered" is not a correction here: the user is sent to Record a sale.
export type CorrectionDecision =
  | { ok: true; note: string; voidOrder: boolean }
  | { ok: false; error: string }
  | { ok: false; recordSale: true };

export function decideCorrection(input: CorrectionCheck): CorrectionDecision {
  if (input.newKey === input.oldKey) return { ok: false, error: "Pick a different disposition from the one already recorded." };
  if (input.newKey === ORDERED_KEY) return { ok: false, recordSale: true }; // the Record a sale form asks for its own note
  const note = checkCorrectionNote(input.note);
  if (!note.ok) return note;
  const voidOrder = input.oldKey === ORDERED_KEY && input.hasLiveOrder;
  if (voidOrder && !input.voidConfirmed) return { ok: false, error: "This call created an order. Tick the box to confirm that the order is voided (it leaves revenue and totals; it is kept, never deleted)." };
  return { ok: true, note: note.note, voidOrder };
}

// ---- the no-answer streak before a call -------------------------------------------------------------------------------

// Rules-mode counter: only a CONNECTED call resets it, a Busy call neither adds nor resets. Rebuilt from the calls that came
// before the corrected one (newest first), so the replay does not depend on today's stored counter.
export function streakBefore(previousResultsNewestFirst: readonly (string | null)[]): number {
  let streak = 0;
  for (const r of previousResultsNewestFirst) {
    if (r === "NO_ANSWER") streak++;
    else if (r === "BUSY") continue;
    else break; // CONNECTED, or a call logged before the rules switch (no result): the count starts again
  }
  return streak;
}

// ---- the customer's state after the correction --------------------------------------------------------------------

export type CorrectedState = {
  currentStatusKey: string;
  callingEligible: boolean;
  blacklisted: boolean;
  lastCallOutcome: string;
  nextContactDate: Date | null;
  stop: StopReason | null; // rules mode: the Stop list reason
  callbackDue: Date | null; // a new callback (Follow Up)
  // rules mode only
  rules: null | {
    result: CallResult;
    timeWindowKey: string;
    callPausedUntil: DateKey | null;
    whatsappPausedUntil: DateKey | null;
    pauseReasonKey: string | null;
    noAnswerStreak: number;
    avoidWindowKey: string | null;
  };
};

export type PlanInput = {
  rulesOn: boolean;
  rule: DispositionRule & OldRuleFields; // the corrected disposition
  callAt: Date; // the original call time: everything is dated from here
  calendar: CalendarData;
  windowMinutes: number;
  noAnswerStreakBefore: number;
  note: string | null;
  reasonCode: string | null;
  followUpAt: Date | null;
};

export function planCorrectedState(input: PlanInput): { ok: true; state: CorrectedState } | { ok: false; error: string } {
  const { rule } = input;
  if (!input.rulesOn) {
    // Old rules: the status's own fields. A Follow Up keeps the date the manager entered.
    if (rule.key === "FOLLOW_UP" && !input.followUpAt) return { ok: false, error: "Set the callback date and time for a Follow Up." };
    let next = computeNextContactDate({ recontactDays: rule.recontactDays }, input.callAt);
    if (rule.key === "FOLLOW_UP" && input.followUpAt) next = input.followUpAt;
    return {
      ok: true,
      state: { currentStatusKey: rule.key, callingEligible: rule.isCallingEligible, blacklisted: rule.isBlacklist, lastCallOutcome: rule.key, nextContactDate: next, stop: null, callbackDue: next, rules: null },
    };
  }
  const effect = applyDisposition({
    rule, now: input.callAt, calendar: input.calendar, windowMinutes: input.windowMinutes,
    noAnswerStreak: input.noAnswerStreakBefore, note: input.note, reasonCode: input.reasonCode, followUpAt: input.followUpAt,
  });
  if (!effect.ok) return { ok: false, error: effect.error };
  const next = effect.nextContactAt ?? (effect.stop ? null : computeNextContactDate({ recontactDays: rule.recontactDays }, input.callAt));
  return {
    ok: true,
    state: {
      currentStatusKey: rule.key,
      callingEligible: effect.stop === null,
      blacklisted: effect.stop !== null,
      lastCallOutcome: rule.key,
      nextContactDate: next,
      stop: effect.stop,
      callbackDue: effect.callback?.dueAt ?? null,
      rules: {
        result: effect.result,
        timeWindowKey: effect.timeWindowKey,
        callPausedUntil: effect.pausedUntil,
        whatsappPausedUntil: effect.whatsappPausedUntil,
        pauseReasonKey: effect.pausedUntil ? rule.key : null,
        noAnswerStreak: effect.noAnswerStreak,
        avoidWindowKey: effect.avoidWindowKey,
      },
    },
  };
}

// ---- what the correction does to the old consequences -----------------------------------------------------------------

export type Consequences = {
  cancelCallback: boolean; // the old disposition's open callback is cancelled
  clearStopEntry: boolean; // the old disposition's Stop list entry is cleared (needs the written reason)
};

export function consequencesToUndo(input: { hasOpenCallbackFromCall: boolean; hasActiveStopEntryFromCall: boolean }): Consequences {
  return { cancelCallback: input.hasOpenCallbackFromCall, clearStopEntry: input.hasActiveStopEntryFromCall };
}

// A correction changes the customer only when this is their latest call; an older call is corrected as a record only.
export function appliesToCustomer(callId: string, latestCallId: string | null): boolean {
  return latestCallId === callId;
}

export const OLDER_CALL_NOTICE = "This is not the customer's latest call. Only the record, its callback and its order are corrected; the customer keeps the state set by their later call.";
