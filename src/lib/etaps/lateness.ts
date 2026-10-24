// "Is a report late?" (docs/PLAN.md T8, requirements 3). The daily report for a day arrives the next morning, the
// weekly report arrives on Monday for the 30 days up to Sunday. A report is DUE until the alert time (setting
// LATE_REPORT_ALERT_TIME, default 07:00, Karachi), and LATE after it. Pure: dates in, a verdict out.

import { dailyExpectedDay, missingDays, weeklyExpectedWindow } from "@/lib/etaps/windows";
import { addCalendarDays, compareDateKeys, karachiDateKey, minutesSinceMidnightKarachi, type DateKey } from "@/lib/time";

export type ReportStatus = "ON_TIME" | "DUE" | "LATE" | "NEVER_LOADED";

export type Lateness = {
  status: ReportStatus;
  expected: DateKey; // the day (daily) or the last day of the 30 (weekly) that should be loaded by now
  lastLoaded: DateKey | null;
  missing: DateKey[]; // daily only: every day after the last loaded one up to the expected day
};

export function alertMinutes(time: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(time.trim());
  if (!m) return 7 * 60;
  return Math.min(23, Number(m[1])) * 60 + Math.min(59, Number(m[2]));
}

export function dailyLateness(lastLoaded: DateKey | null, now: Date, alertTime: string): Lateness {
  const expected = dailyExpectedDay(now);
  if (lastLoaded === null) return { status: "NEVER_LOADED", expected, lastLoaded, missing: [] };
  const missing = compareDateKeys(lastLoaded, expected) >= 0 ? [] : missingDays(lastLoaded, addCalendarDays(expected, 1));
  if (missing.length === 0) return { status: "ON_TIME", expected, lastLoaded, missing };
  // only yesterday is missing and it is still early in the morning: not late yet
  const stillDue = missing.length === 1 && minutesSinceMidnightKarachi(now) < alertMinutes(alertTime);
  return { status: stillDue ? "DUE" : "LATE", expected, lastLoaded, missing };
}

export function weeklyLateness(lastLoadedEnd: DateKey | null, now: Date, alertTime: string): Lateness {
  const expected = weeklyExpectedWindow(now).toKey;
  if (lastLoadedEnd === null) return { status: "NEVER_LOADED", expected, lastLoaded: null, missing: [] };
  if (compareDateKeys(lastLoadedEnd, expected) >= 0) return { status: "ON_TIME", expected, lastLoaded: lastLoadedEnd, missing: [] };
  // the report for the week ending on `expected` is due on the next day (Monday) after the alert time
  const dueDay = addCalendarDays(expected, 1);
  const today = karachiDateKey(now);
  const early = today === dueDay && minutesSinceMidnightKarachi(now) < alertMinutes(alertTime);
  return { status: early || compareDateKeys(today, dueDay) < 0 ? "DUE" : "LATE", expected, lastLoaded: lastLoadedEnd, missing: [] };
}
