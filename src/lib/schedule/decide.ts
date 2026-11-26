// T-SCHEDULE: the pure rule for the automatic daily assignment. Railway's scheduler calls the endpoint every 10 minutes, every day
// (its own schedule is fixed in Railway); THIS rule decides whether the call does anything. That is how the run time can be a
// Setting, and how a failed or missed attempt is simply tried again 10 minutes later.

export type ScheduleSkipReason = "SWITCH_OFF" | "NOT_WORKING_DAY" | "ALREADY_RAN" | "TOO_EARLY";

export type ScheduleDecision = { action: "RUN" } | { action: "SKIP"; reason: ScheduleSkipReason };

// How long after the run time a missing run turns the dashboard banner red (the call may simply be a few minutes late).
export const OVERDUE_GRACE_MINUTES = 30;

// "08:30" -> 510. The Settings screen only accepts HH:MM, so a bad value is a programming error.
export function timeToMinutes(hhmm: string): number {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm);
  if (!m) throw new Error(`not a time like 08:30: ${hhmm}`);
  return Number(m[1]) * 60 + Number(m[2]);
}

export type ScheduleInput = {
  switchOn: boolean; // the Owner's AUTO_ASSIGN_MODE switch
  workingDay: boolean; // Mon to Sat (Karachi)
  minutesNow: number; // minutes since midnight, Karachi
  runTime: string; // the Setting, "HH:MM"
  ranToday: boolean; // a daily run (by hand or automatic) already happened today
};

// The order matters: with the switch OFF nothing ever happens; a run that already happened today (even one pressed by hand) is never
// repeated; before the run time the call does nothing; from the run time on (all day) the first call that finds no run does it.
export function decideScheduledRun(i: ScheduleInput): ScheduleDecision {
  if (!i.switchOn) return { action: "SKIP", reason: "SWITCH_OFF" };
  if (!i.workingDay) return { action: "SKIP", reason: "NOT_WORKING_DAY" };
  if (i.ranToday) return { action: "SKIP", reason: "ALREADY_RAN" };
  if (i.minutesNow < timeToMinutes(i.runTime)) return { action: "SKIP", reason: "TOO_EARLY" };
  return { action: "RUN" };
}

// True when the run should have happened by now (run time plus the grace). Used only to make the dashboard banner red.
export function isOverdue(i: { minutesNow: number; runTime: string; graceMinutes?: number }): boolean {
  return i.minutesNow >= timeToMinutes(i.runTime) + (i.graceMinutes ?? OVERDUE_GRACE_MINUTES);
}

export const SKIP_TEXT: Record<ScheduleSkipReason, string> = {
  SWITCH_OFF: "automatic assignment is switched off",
  NOT_WORKING_DAY: "today is a day off",
  ALREADY_RAN: "today's assignment already ran",
  TOO_EARLY: "it is before the run time",
};
