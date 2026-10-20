// Duty hours and working-day calendar (docs/PLAN.md section 10, requirements 7C).
//
// Pure functions: the schedules and closures are passed in, so nothing here
// touches the database. All days are Karachi calendar days (DateKey).
// "Working day" always means a working day of ONE calendar: the agents'
// calendar, the WhatsApp operator's calendar, or one person's own calendar.
//
// Precedence for a given person and day (first match wins):
//   1. the person's own closure: leave / day off (not working) or short shift (own hours)
//   2. the group's closure for that date: holiday (not working) or short shift
//   3. the person's own weekly schedule
//   4. the group's weekly schedule
//   5. the built-in default for the group
// Within one level an "off" closure beats a short shift.

import {
  addCalendarDays,
  dateKeyWeekday,
  daysBetweenDateKeys,
  instantFromKarachi,
  karachiDateKey,
  minutesSinceMidnightKarachi,
  type DateKey,
} from "@/lib/time";

export type ScheduleScope = "AGENTS" | "WHATSAPP" | "USER";
export type ClosureKind = "HOLIDAY" | "LEAVE" | "DAY_OFF" | "SHORT_SHIFT";

export type DutyRule = {
  scope: ScheduleScope;
  userId?: string | null;
  weekday: number; // 0 = Monday ... 6 = Sunday
  isWorking: boolean;
  startMinute: number; // minutes after Karachi midnight
  endMinute: number;
};

export type Closure = {
  scope: ScheduleScope;
  userId?: string | null;
  dateKey: DateKey;
  kind: ClosureKind;
  startMinute?: number | null; // SHORT_SHIFT only
  endMinute?: number | null;
  label?: string | null;
};

export type CalendarData = { schedules: readonly DutyRule[]; closures: readonly Closure[] };

export type Who = { scope: "AGENTS" | "WHATSAPP"; userId?: string };

export type DutyReason =
  | "USER_OFF"
  | "USER_SHORT_SHIFT"
  | "GROUP_HOLIDAY"
  | "GROUP_SHORT_SHIFT"
  | "USER_SCHEDULE"
  | "GROUP_SCHEDULE"
  | "DEFAULT_SCHEDULE";

export type Duty = { working: boolean; startMinute: number; endMinute: number; reason: DutyReason };

export class CalendarError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CalendarError";
  }
}

// Built-in defaults (requirements 7C). The WhatsApp operator's hours are not
// fixed yet; the manager sets them, so 09:00 to 18:00 here is only a placeholder.
const DEFAULT_START = 9 * 60;
const DEFAULT_END = 18 * 60;

export const DEFAULT_SCHEDULES: Record<"AGENTS" | "WHATSAPP", readonly DutyRule[]> = {
  AGENTS: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
    scope: "AGENTS" as const,
    weekday,
    isWorking: weekday <= 5, // Monday to Saturday; Sunday off
    startMinute: DEFAULT_START,
    endMinute: DEFAULT_END,
  })),
  WHATSAPP: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
    scope: "WHATSAPP" as const,
    weekday,
    isWorking: true, // every day including Sunday
    startMinute: DEFAULT_START,
    endMinute: DEFAULT_END,
  })),
};

const SEARCH_LIMIT_DAYS = 400;

function checkMinutes(start: number, end: number, what: string): void {
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end > 24 * 60 || start >= end) {
    throw new CalendarError(`Invalid duty hours in ${what}: ${start} to ${end}.`);
  }
}

function ruleToDuty(rule: DutyRule, reason: DutyReason): Duty {
  if (!rule.isWorking) return { working: false, startMinute: 0, endMinute: 0, reason };
  checkMinutes(rule.startMinute, rule.endMinute, "a schedule");
  return { working: true, startMinute: rule.startMinute, endMinute: rule.endMinute, reason };
}

function closuresToDuty(closures: Closure[], offReason: DutyReason, shiftReason: DutyReason): Duty | null {
  if (closures.length === 0) return null;
  if (closures.some((c) => c.kind !== "SHORT_SHIFT")) {
    return { working: false, startMinute: 0, endMinute: 0, reason: offReason };
  }
  let start = 0;
  let end = 24 * 60;
  for (const closure of closures) {
    if (closure.startMinute == null || closure.endMinute == null) {
      throw new CalendarError("A short shift needs a start and an end time.");
    }
    checkMinutes(closure.startMinute, closure.endMinute, "a short shift");
    start = Math.max(start, closure.startMinute);
    end = Math.min(end, closure.endMinute);
  }
  if (start >= end) return { working: false, startMinute: 0, endMinute: 0, reason: offReason };
  return { working: true, startMinute: start, endMinute: end, reason: shiftReason };
}

export function dutyFor(who: Who, dateKey: DateKey, data: CalendarData): Duty {
  const weekday = dateKeyWeekday(dateKey); // also validates the key

  const onDate = data.closures.filter((c) => c.dateKey === dateKey);
  const userClosures = who.userId
    ? onDate.filter((c) => c.scope === "USER" && c.userId === who.userId)
    : [];
  const userDuty = closuresToDuty(userClosures, "USER_OFF", "USER_SHORT_SHIFT");
  if (userDuty) return userDuty;

  const groupClosures = onDate.filter((c) => c.scope === who.scope && !c.userId);
  const groupDuty = closuresToDuty(groupClosures, "GROUP_HOLIDAY", "GROUP_SHORT_SHIFT");
  if (groupDuty) return groupDuty;

  if (who.userId) {
    const own = data.schedules.find((r) => r.scope === "USER" && r.userId === who.userId && r.weekday === weekday);
    if (own) return ruleToDuty(own, "USER_SCHEDULE");
  }
  const group = data.schedules.find((r) => r.scope === who.scope && !r.userId && r.weekday === weekday);
  if (group) return ruleToDuty(group, "GROUP_SCHEDULE");

  const fallback = DEFAULT_SCHEDULES[who.scope].find((r) => r.weekday === weekday)!;
  return ruleToDuty(fallback, "DEFAULT_SCHEDULE");
}

export function isWorkingDay(who: Who, dateKey: DateKey, data: CalendarData): boolean {
  return dutyFor(who, dateKey, data).working;
}

// n = 0: the same day if it is a working day, otherwise the next working day.
// n >= 1: moves forward n working days, counting only working days AFTER dateKey
//         (so the result is always a working day).
export function addWorkingDays(dateKey: DateKey, n: number, who: Who, data: CalendarData): DateKey {
  if (!Number.isInteger(n) || n < 0) throw new CalendarError("Number of working days must be a whole number, 0 or more.");
  let current = dateKey;
  let remaining = n;
  if (remaining === 0 && isWorkingDay(who, current, data)) return current;
  if (remaining === 0) remaining = 1;
  for (let i = 0; i < SEARCH_LIMIT_DAYS + n * 7; i++) {
    current = addCalendarDays(current, 1);
    if (isWorkingDay(who, current, data)) {
      remaining -= 1;
      if (remaining === 0) return current;
    }
  }
  throw new CalendarError("No working day found: the calendar has no working days in the next 400 days.");
}

export function nextWorkingDayOnOrAfter(dateKey: DateKey, who: Who, data: CalendarData): DateKey {
  return addWorkingDays(dateKey, 0, who, data);
}

// Working days d with from < d <= to. 0 when to is not after from.
export function workingDaysBetween(fromKey: DateKey, toKey: DateKey, who: Who, data: CalendarData): number {
  const span = daysBetweenDateKeys(fromKey, toKey);
  if (span <= 0) return 0;
  let count = 0;
  for (let i = 1; i <= span; i++) {
    if (isWorkingDay(who, addCalendarDays(fromKey, i), data)) count += 1;
  }
  return count;
}

export function isWithinDuty(instant: Date, who: Who, data: CalendarData): boolean {
  const duty = dutyFor(who, karachiDateKey(instant), data);
  if (!duty.working) return false;
  const minute = minutesSinceMidnightKarachi(instant);
  return minute >= duty.startMinute && minute < duty.endMinute;
}

// The first moment at or after `instant` when this person is on duty. A callback
// set for a day off, before opening or after closing is moved to this moment;
// `moved` tells the screen to show a notice.
export function nextWorkingTime(
  instant: Date,
  who: Who,
  data: CalendarData
): { instant: Date; moved: boolean } {
  const key = karachiDateKey(instant);
  const duty = dutyFor(who, key, data);
  if (duty.working) {
    const minute = minutesSinceMidnightKarachi(instant);
    if (minute >= duty.startMinute && minute < duty.endMinute) return { instant, moved: false };
    if (minute < duty.startMinute) return { instant: instantFromKarachi(key, duty.startMinute), moved: true };
  }
  const nextKey = addWorkingDays(key, 1, who, data);
  const nextDuty = dutyFor(who, nextKey, data);
  return { instant: instantFromKarachi(nextKey, nextDuty.startMinute), moved: true };
}

// The last working hour of a day (requirement 7B: everything still uncalled is
// offered then, whatever its preferred time window). null on a non-working day.
export function lastWorkingHour(
  dateKey: DateKey,
  who: Who,
  data: CalendarData,
  minutes = 60
): { startMinute: number; endMinute: number } | null {
  const duty = dutyFor(who, dateKey, data);
  if (!duty.working) return null;
  return { startMinute: Math.max(duty.startMinute, duty.endMinute - minutes), endMinute: duty.endMinute };
}
