// What a disposition does to a customer (requirements 5.1): when they may come up again, whether they are paused,
// whether they go to the Stop list, whether a callback is created. One pure function, so the same rules serve the
// call screen, the tests and the "explain" screen. All dates are Karachi days and the agents' working calendar.
//
// "3 no-answers in a row": only a CONNECTED call resets the count; a Busy call neither adds to it nor resets it.

import { addWorkingDays, dutyFor, isWithinDuty, nextWorkingTime, type CalendarData, type Who } from "@/lib/calendar";
import { NOT_INTERESTED_REASONS, type CallResult, type DispositionRule, type StopReason } from "@/lib/rules/types";
import { instantFromKarachi, karachiDateKey, minutesSinceMidnightKarachi, type DateKey } from "@/lib/time";

const AGENTS: Who = { scope: "AGENTS" };

// Power Off (T-TEAM) counts as no answer. Call Dropped and Already Called are connected calls (the default).
export const RESULT_BY_KEY: Record<string, CallResult> = { NO_ANSWER: "NO_ANSWER", POWER_OFF: "NO_ANSWER", BUSY: "BUSY" };
export const resultFor = (key: string): CallResult => RESULT_BY_KEY[key] ?? "CONNECTED";

// ---- time windows (the day's duty hours cut into pieces of CALL_WINDOW_MINUTES) ----------------------------------

export function windowIndexAt(instant: Date, calendar: CalendarData, windowMinutes: number): number {
  const duty = dutyFor(AGENTS, karachiDateKey(instant), calendar);
  if (!duty.working) return 0;
  const minute = minutesSinceMidnightKarachi(instant);
  const last = Math.max(0, Math.ceil((duty.endMinute - duty.startMinute) / windowMinutes) - 1);
  return Math.min(last, Math.max(0, Math.floor((minute - duty.startMinute) / windowMinutes)));
}

export const windowKey = (index: number) => `W${index}`;
export const windowKeyFor = (instant: Date, calendar: CalendarData, windowMinutes: number) => windowKey(windowIndexAt(instant, calendar, windowMinutes));

// The start of a window on a working day; the first window when the index no longer fits that day's hours.
export function windowStart(day: DateKey, index: number, calendar: CalendarData, windowMinutes: number): Date {
  const duty = dutyFor(AGENTS, day, calendar);
  const start = duty.startMinute + index * windowMinutes;
  return instantFromKarachi(day, start < duty.endMinute ? start : duty.startMinute);
}

// The first window of `day` that is not `avoid` (so a retry never repeats the time of day that just failed).
export function differentWindowStart(day: DateKey, avoidKey: string | null, calendar: CalendarData, windowMinutes: number): { at: Date; key: string } {
  const duty = dutyFor(AGENTS, day, calendar);
  const count = Math.max(1, Math.ceil((duty.endMinute - duty.startMinute) / windowMinutes));
  for (let i = 0; i < count; i++) {
    if (windowKey(i) !== avoidKey) return { at: windowStart(day, i, calendar, windowMinutes), key: windowKey(i) };
  }
  return { at: windowStart(day, 0, calendar, windowMinutes), key: windowKey(0) }; // only one window a day: nothing to choose
}

// ---- the effect of a disposition ---------------------------------------------------------------------------------

export type DispositionInput = {
  rule: DispositionRule;
  now: Date;
  calendar: CalendarData;
  windowMinutes: number; // CALL_WINDOW_MINUTES
  noAnswerStreak: number; // before this call
  note?: string | null;
  reasonCode?: string | null;
  followUpAt?: Date | null; // a Follow Up's callback date and time (Karachi instant)
};

export type DispositionEffect =
  | {
      ok: true;
      result: CallResult;
      timeWindowKey: string; // the window this call was made in
      noAnswerStreak: number; // after this call
      nextContactAt: Date | null; // when the customer may come up again; null = no automatic recontact
      pausedUntil: DateKey | null; // the first day they may be called again
      whatsappPausedUntil: DateKey | null;
      avoidWindowKey: string | null; // the next call should NOT be in this window
      stop: StopReason | null; // goes to the Stop list
      callback: { dueAt: Date; moved: boolean } | null;
      longPause: boolean;
    }
  | { ok: false; error: string };

const fail = (error: string): DispositionEffect => ({ ok: false, error });

export function applyDisposition(input: DispositionInput): DispositionEffect {
  const { rule, now, calendar, windowMinutes } = input;
  const note = (input.note ?? "").trim();

  if (rule.noteRequired && note.length < 3) return fail(`A short note is required for "${rule.label}".`);
  if (rule.reasonRequired && !(NOT_INTERESTED_REASONS as readonly string[]).includes(input.reasonCode ?? "")) {
    return fail(`Choose a reason for "${rule.label}" (${NOT_INTERESTED_REASONS.join(", ")}).`);
  }
  if (rule.callbackRequired && (!(input.followUpAt instanceof Date) || Number.isNaN(input.followUpAt.getTime()) || input.followUpAt.getTime() <= now.getTime())) {
    return fail(`Set the callback date and time for "${rule.label}" (in the future).`);
  }

  const result = resultFor(rule.key);
  const today = karachiDateKey(now);
  const currentWindow = windowKeyFor(now, calendar, windowMinutes);
  const streakAfter = result === "NO_ANSWER" ? input.noAnswerStreak + 1 : result === "CONNECTED" ? 0 : input.noAnswerStreak;

  const base = { result, timeWindowKey: currentWindow, noAnswerStreak: streakAfter, avoidWindowKey: null as string | null, longPause: false };
  const empty = { nextContactAt: null as Date | null, pausedUntil: null as DateKey | null, whatsappPausedUntil: null as DateKey | null, stop: null as StopReason | null, callback: null as { dueAt: Date; moved: boolean } | null };

  // Don't Call Again, Wrong Number, Complaint: always the Stop list, never a pause time.
  if (rule.isFixedStop || rule.stopReason) {
    return { ok: true, ...base, ...empty, noAnswerStreak: streakAfter, stop: rule.stopReason };
  }

  // Follow Up: the agent's own callback; the customer stays on that agent's list until then.
  if (rule.callbackRequired) {
    const moved = nextWorkingTime(input.followUpAt as Date, AGENTS, calendar);
    return { ok: true, ...base, ...empty, nextContactAt: moved.instant, callback: { dueAt: moved.instant, moved: moved.moved } };
  }

  const startOfDuty = (day: DateKey) => windowStart(day, 0, calendar, windowMinutes);
  const whatsappFor = (day: DateKey | null) => (rule.pausesWhatsapp ? day : null);

  switch (rule.retryMode) {
    case "NEXT_WORKING_DAY_OTHER_WINDOW": {
      const limit = rule.attemptsBeforeLongPause;
      if (result === "NO_ANSWER" && limit && limit > 0 && streakAfter >= limit && rule.longPauseWorkingDays) {
        const day = addWorkingDays(today, rule.longPauseWorkingDays, AGENTS, calendar);
        return { ok: true, ...base, ...empty, noAnswerStreak: 0, longPause: true, nextContactAt: startOfDuty(day), pausedUntil: day, whatsappPausedUntil: whatsappFor(day) };
      }
      const day = addWorkingDays(today, 1, AGENTS, calendar);
      const pick = differentWindowStart(day, currentWindow, calendar, windowMinutes);
      return { ok: true, ...base, ...empty, avoidWindowKey: currentWindow, nextContactAt: pick.at };
    }
    case "SAME_DAY_LATER_OR_NEXT_DAY": {
      const later = new Date(now.getTime() + (rule.retryAfterMinutes ?? 120) * 60_000);
      if (karachiDateKey(later) === today && isWithinDuty(later, AGENTS, calendar)) return { ok: true, ...base, ...empty, nextContactAt: later };
      const day = addWorkingDays(today, 1, AGENTS, calendar);
      return { ok: true, ...base, ...empty, nextContactAt: startOfDuty(day) };
    }
    case "FIXED_WORKING_DAYS": {
      const day = addWorkingDays(today, rule.pauseWorkingDays ?? 0, AGENTS, calendar);
      return { ok: true, ...base, ...empty, nextContactAt: startOfDuty(day), pausedUntil: day, whatsappPausedUntil: whatsappFor(day) };
    }
    default:
      return { ok: true, ...base, ...empty };
  }
}

// Is this customer still paused today? (pausedUntil is the first day they may be called again.)
export function isPausedOn(pausedUntil: DateKey | null, today: DateKey): boolean {
  return pausedUntil !== null && today < pausedUntil;
}
