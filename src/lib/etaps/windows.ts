// Window checks: does the file cover the days it should? (docs/PLAN.md section 5.4, with the Owner's rule.)
//
// The window is always checked against the ORDER DATES INSIDE THE FILE. The expected day comes from the
// day of the upload (a daily file normally covers the day before the upload, in Karachi time) or from a
// day the uploader picked on screen. The date in the file name is only a warning, never a reason to
// accept or refuse. Pure: no database.

import { issue, type EtapsIssue } from "@/lib/etaps/issue";
import {
  addCalendarDays,
  compareDateKeys,
  dateKeyWeekday,
  daysBetweenDateKeys,
  isValidDateKey,
  karachiDateKey,
  startOfKarachiDay,
  type DateKey,
} from "@/lib/time";

export type WindowStatus = "OK" | "REJECTED" | "NEEDS_CONFIRMATION";

export type WindowResult = {
  status: WindowStatus;
  issues: EtapsIssue[];
  daysFound: DateKey[]; // distinct Karachi days of the order dates, oldest first
  actualFrom: Date | null;
  actualTo: Date | null;
  // A manager may force a REJECTED file by typing the date and a reason (T8). Never for a structural problem.
  forceable: boolean;
};

// The first valid YYYY-MM-DD in a file name such as "etaps_daily_2026-10-15.xlsx"; null if there is none.
export function filenameDate(filename: string): DateKey | null {
  const m = /(\d{4}-\d{2}-\d{2})/.exec(filename);
  return m && isValidDateKey(m[1]) ? m[1] : null;
}

// The day a daily file is expected to cover when nobody picked one: the Karachi day before the upload.
export function dailyExpectedDay(uploadedAt: Date): DateKey {
  return addCalendarDays(karachiDateKey(uploadedAt), -1);
}

export type ExpectedWindow = { fromKey: DateKey; toKey: DateKey; from: Date; toExclusive: Date };

// 30 days ending on `endKey` (inclusive): endKey - 29 days 00:00 up to the end of endKey, Karachi time.
export function weeklyWindowEndingOn(endKey: DateKey, days = 30): ExpectedWindow {
  const fromKey = addCalendarDays(endKey, -(days - 1));
  return { fromKey, toKey: endKey, from: startOfKarachiDay(fromKey), toExclusive: startOfKarachiDay(addCalendarDays(endKey, 1)) };
}

// The weekly report covers the 30 days up to the last Sunday before the upload (a Monday upload: yesterday).
export function weeklyExpectedWindow(uploadedAt: Date, days = 30): ExpectedWindow {
  const yesterday = addCalendarDays(karachiDateKey(uploadedAt), -1);
  // weekday: 0 = Monday ... 6 = Sunday (src/lib/time.ts), so Sunday is 0 days back and Monday is 1.
  const sunday = addCalendarDays(yesterday, -((dateKeyWeekday(yesterday) + 1) % 7));
  return weeklyWindowEndingOn(sunday, days);
}

const range = (dates: readonly Date[]) => {
  if (dates.length === 0) return { from: null, to: null };
  let from = dates[0];
  let to = dates[0];
  for (const d of dates) {
    if (d < from) from = d;
    if (d > to) to = d;
  }
  return { from, to };
};

const distinctDays = (dates: readonly Date[]): DateKey[] => [...new Set(dates.map(karachiDateKey))].sort(compareDateKeys);

export function checkDailyWindow(input: {
  orderDates: readonly Date[];
  expectedDay: DateKey;
  stampDay?: DateKey | null; // the date in the file name; a warning only
  confirmedEmpty?: boolean; // the uploader ticked "this day really had no orders"
}): WindowResult {
  const issues: EtapsIssue[] = [];
  const daysFound = distinctDays(input.orderDates);
  const { from, to } = range(input.orderDates);
  const base = { daysFound, actualFrom: from, actualTo: to };

  if (input.stampDay && input.stampDay !== input.expectedDay && input.stampDay !== addCalendarDays(input.expectedDay, 1)) {
    issues.push(issue("WARNING", "STAMP_DIFFERS", `The date in the file name (${input.stampDay}) is neither the report day (${input.expectedDay}) nor the day after. The order dates inside the file are what counts.`));
  }

  if (daysFound.length === 0) {
    if (input.confirmedEmpty) return { status: "OK", issues, ...base, forceable: false };
    issues.push(issue("ERROR", "EMPTY_DAY", `The file has no orders. Tick "this day really had no orders" if ${input.expectedDay} had none.`));
    return { status: "NEEDS_CONFIRMATION", issues, ...base, forceable: false };
  }
  if (daysFound.length > 1) {
    issues.push(issue("ERROR", "MIXED_DAYS", `A daily file must hold one day, but the orders are from ${daysFound.length} days (${daysFound[0]} to ${daysFound[daysFound.length - 1]}). Expected ${input.expectedDay}.`));
    return { status: "REJECTED", issues, ...base, forceable: true };
  }
  if (daysFound[0] !== input.expectedDay) {
    issues.push(issue("ERROR", "WRONG_DAY", `The orders in this file are from ${daysFound[0]}, but ${input.expectedDay} was expected.`));
    return { status: "REJECTED", issues, ...base, forceable: true };
  }
  return { status: "OK", issues, ...base, forceable: false };
}

export function checkWeeklyWindow(input: {
  orderDates: readonly Date[];
  window: ExpectedWindow;
  stampDay?: DateKey | null; // the date in the file name; a warning only
  startGapWarnDays?: number; // default 3
}): WindowResult {
  const issues: EtapsIssue[] = [];
  const daysFound = distinctDays(input.orderDates);
  const { from, to } = range(input.orderDates);
  const base = { daysFound, actualFrom: from, actualTo: to };
  const { window } = input;

  if (input.stampDay && (compareDateKeys(input.stampDay, window.toKey) < 0 || daysBetweenDateKeys(window.toKey, input.stampDay) > 7)) {
    issues.push(issue("WARNING", "STAMP_DIFFERS", `The date in the file name (${input.stampDay}) is not within a week after the end of the expected window (${window.toKey}). The order dates inside the file are what counts.`));
  }

  if (input.orderDates.length === 0) {
    issues.push(issue("ERROR", "EMPTY_FILE", "The weekly file has no orders."));
    return { status: "REJECTED", issues, ...base, forceable: false };
  }

  const after = input.orderDates.filter((d) => d >= window.toExclusive).length;
  if (after > 0) {
    issues.push(issue("ERROR", "AFTER_WINDOW", `${after} order(s) are dated after the end of the expected window (${window.toKey}); the latest is ${karachiDateKey(to!)}. This looks like the wrong report.`));
    return { status: "REJECTED", issues, ...base, forceable: true };
  }

  const before = input.orderDates.filter((d) => d < window.from).length;
  if (before > 0) {
    issues.push(issue("WARNING", "BEFORE_WINDOW", `${before} order(s) are dated before the start of the expected window (${window.fromKey}).`));
  }
  const gap = daysBetweenDateKeys(window.fromKey, daysFound[0]);
  if (gap > (input.startGapWarnDays ?? 3)) {
    issues.push(issue("WARNING", "GAP_AT_START", `The oldest order is ${daysFound[0]}, ${gap} days after the start of the window (${window.fromKey}). The file may be missing the first days.`));
  }
  return { status: "OK", issues, ...base, forceable: false };
}

// Days between the last accepted daily file and this one that no accepted file covers (a warning, not a block).
export function missingDays(lastAcceptedDay: DateKey | null, thisDay: DateKey): DateKey[] {
  if (!lastAcceptedDay) return [];
  const out: DateKey[] = [];
  for (let d = addCalendarDays(lastAcceptedDay, 1); compareDateKeys(d, thisDay) < 0; d = addCalendarDays(d, 1)) out.push(d);
  return out;
}

// The real etaps order export (T-HISTORY, 12 Nov 2026) is not one day: it lists every order since the last export, so it is
// checked as a ROLLING window. The orders must not be dated after the export day (the day in the file name, else the upload
// day), and the file must not reach back further than `maxSpanDays`. The window it covers is what the file actually holds.
export function checkRollingWindow(input: {
  orderDates: readonly Date[];
  exportDay: DateKey; // the day in the file name, else the day of the upload
  confirmedEmpty?: boolean;
  maxSpanDays?: number; // default 62
}): WindowResult {
  const issues: EtapsIssue[] = [];
  const daysFound = distinctDays(input.orderDates);
  const { from, to } = range(input.orderDates);
  const base = { daysFound, actualFrom: from, actualTo: to };
  if (daysFound.length === 0) {
    if (input.confirmedEmpty) return { status: "OK", issues, ...base, forceable: false };
    issues.push(issue("ERROR", "EMPTY_DAY", "The file has no orders. Tick the box if there really were none."));
    return { status: "NEEDS_CONFIRMATION", issues, ...base, forceable: false };
  }
  const after = input.orderDates.filter((d) => karachiDateKey(d) > input.exportDay).length;
  if (after > 0) {
    issues.push(issue("ERROR", "AFTER_EXPORT_DAY", `${after} order(s) are dated after the day of the export (${input.exportDay}); the latest is ${daysFound[daysFound.length - 1]}. This looks like the wrong file.`));
    return { status: "REJECTED", issues, ...base, forceable: true };
  }
  const span = daysBetweenDateKeys(daysFound[0], daysFound[daysFound.length - 1]) + 1;
  if (span > (input.maxSpanDays ?? 62)) {
    issues.push(issue("ERROR", "SPAN_TOO_LONG", `The orders cover ${span} days (${daysFound[0]} to ${daysFound[daysFound.length - 1]}). A daily upload covers up to ${input.maxSpanDays ?? 62} days; use the one-time history import for older orders.`));
    return { status: "REJECTED", issues, ...base, forceable: true };
  }
  return { status: "OK", issues, ...base, forceable: false };
}

export function rollingWindowOf(daysFound: readonly DateKey[]): ExpectedWindow | null {
  if (daysFound.length === 0) return null;
  const fromKey = daysFound[0], toKey = daysFound[daysFound.length - 1];
  return { fromKey, toKey, from: startOfKarachiDay(fromKey), toExclusive: startOfKarachiDay(addCalendarDays(toKey, 1)) };
}
