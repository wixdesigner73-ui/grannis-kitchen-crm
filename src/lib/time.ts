// Business time (Asia/Karachi). docs/PLAN.md section 10.
//
// Rule: no other file may use getDate()/getDay()/getFullYear(), new Date(y, m, d)
// or "divide by 86_400_000" to decide which calendar day something belongs to.
// The server's own time zone (UTC on Railway, Karachi on this PC) must never
// change a business result. Everything here works on an explicit time zone.
//
// Vocabulary:
//   instant  - an exact moment (JavaScript Date).
//   DateKey  - a Karachi calendar day as text, "2026-10-17".
//   DbDate   - what a Prisma @db.Date column holds: a Date at UTC midnight whose
//              UTC year/month/day ARE the Karachi calendar day.
//   weekday  - 0 = Monday ... 6 = Sunday.

export const BUSINESS_TIMEZONE = "Asia/Karachi";

export type DateKey = string;

export class TimeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TimeError";
  }
}

const MINUTE_MS = 60_000;

const partsFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: BUSINESS_TIMEZONE,
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

export type KarachiParts = { year: number; month: number; day: number; hour: number; minute: number; second: number };

function assertValidInstant(instant: Date): void {
  if (!(instant instanceof Date) || Number.isNaN(instant.getTime())) throw new TimeError("Invalid date/time.");
}

// ---- date keys ---------------------------------------------------------------

const DATE_KEY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

export function formatDateKey(year: number, month: number, day: number): DateKey {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function parseDateKey(key: string): { year: number; month: number; day: number } {
  const match = DATE_KEY_PATTERN.exec(key);
  if (!match) throw new TimeError(`Not a date key (YYYY-MM-DD): ${key}`);
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
    throw new TimeError(`Not a real calendar date: ${key}`);
  }
  return { year, month, day };
}

export function isValidDateKey(key: unknown): key is DateKey {
  if (typeof key !== "string") return false;
  try {
    parseDateKey(key);
    return true;
  } catch {
    return false;
  }
}

export function addCalendarDays(key: DateKey, days: number): DateKey {
  const { year, month, day } = parseDateKey(key);
  const moved = new Date(Date.UTC(year, month - 1, day + days));
  return formatDateKey(moved.getUTCFullYear(), moved.getUTCMonth() + 1, moved.getUTCDate());
}

// 0 = Monday ... 6 = Sunday.
export function dateKeyWeekday(key: DateKey): number {
  const { year, month, day } = parseDateKey(key);
  const utcDay = new Date(Date.UTC(year, month - 1, day)).getUTCDay(); // 0 = Sunday
  return (utcDay + 6) % 7;
}

// Whole calendar days from a to b (negative if b is earlier).
export function daysBetweenDateKeys(a: DateKey, b: DateKey): number {
  const pa = parseDateKey(a);
  const pb = parseDateKey(b);
  const ms = Date.UTC(pb.year, pb.month - 1, pb.day) - Date.UTC(pa.year, pa.month - 1, pa.day);
  return Math.round(ms / (24 * 60 * MINUTE_MS));
}

export function compareDateKeys(a: DateKey, b: DateKey): number {
  parseDateKey(a);
  parseDateKey(b);
  return a < b ? -1 : a > b ? 1 : 0;
}

// ---- instants <-> Karachi calendar ---------------------------------------------

export function karachiParts(instant: Date): KarachiParts {
  assertValidInstant(instant);
  const values: Record<string, number> = {};
  for (const part of partsFormatter.formatToParts(instant)) {
    if (part.type !== "literal") values[part.type] = Number(part.value);
  }
  return {
    year: values.year,
    month: values.month,
    day: values.day,
    hour: values.hour,
    minute: values.minute,
    second: values.second,
  };
}

export function karachiDateKey(instant: Date): DateKey {
  const p = karachiParts(instant);
  return formatDateKey(p.year, p.month, p.day);
}

export function karachiWeekday(instant: Date): number {
  return dateKeyWeekday(karachiDateKey(instant));
}

export function minutesSinceMidnightKarachi(instant: Date): number {
  const p = karachiParts(instant);
  return p.hour * 60 + p.minute;
}

// How far Karachi local time is ahead of UTC at a given instant (ms).
function offsetAt(instantMs: number): number {
  const p = karachiParts(new Date(instantMs));
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(instantMs / 1000) * 1000;
}

// The exact instant at which Karachi's clock shows the given day and minute of day.
export function instantFromKarachi(key: DateKey, minuteOfDay = 0): Date {
  if (!Number.isInteger(minuteOfDay) || minuteOfDay < 0 || minuteOfDay > 24 * 60) {
    throw new TimeError(`Minute of day out of range: ${minuteOfDay}`);
  }
  const { year, month, day } = parseDateKey(key);
  const guess = Date.UTC(year, month - 1, day, 0, minuteOfDay);
  const first = guess - offsetAt(guess);
  const second = guess - offsetAt(first);
  return new Date(second);
}

export function startOfKarachiDay(key: DateKey): Date {
  return instantFromKarachi(key, 0);
}

// [start, end) of a Karachi calendar day, as instants. Use this for timestamp
// columns (createdAt, dueDate, orderDate...), never "UTC midnight + 24 hours".
export function karachiDayRange(key: DateKey): { start: Date; end: Date } {
  return { start: startOfKarachiDay(key), end: startOfKarachiDay(addCalendarDays(key, 1)) };
}

export function karachiDayRangeOf(instant: Date): { start: Date; end: Date } {
  return karachiDayRange(karachiDateKey(instant));
}

// Parses what an <input type="datetime-local"> sends ("2026-10-17T15:00" or with
// seconds) as KARACHI local time. Returns null if the text is not valid.
export function parseKarachiLocalDateTime(text: string): Date | null {
  const match = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(text.trim());
  if (!match) return null;
  const hour = Number(match[2]);
  const minute = Number(match[3]);
  if (hour > 23 || minute > 59) return null;
  try {
    parseDateKey(match[1]);
    return instantFromKarachi(match[1], hour * 60 + minute);
  } catch {
    return null;
  }
}

// "2026-10-17 00:30" in Karachi time.
export function formatKarachi(instant: Date): string {
  const p = karachiParts(instant);
  const hh = String(p.hour).padStart(2, "0");
  const mm = String(p.minute).padStart(2, "0");
  return `${formatDateKey(p.year, p.month, p.day)} ${hh}:${mm}`;
}

// ---- @db.Date helpers --------------------------------------------------------------

export function dateKeyToDbDate(key: DateKey): Date {
  const { year, month, day } = parseDateKey(key);
  return new Date(Date.UTC(year, month - 1, day));
}

export function dbDateToDateKey(date: Date): DateKey {
  assertValidInstant(date);
  return formatDateKey(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
}

// Today's Karachi calendar day as a @db.Date value. This replaces the old
// `new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()))` copies,
// which used the server's own time zone.
export function todayDbDate(now: Date = new Date()): Date {
  return dateKeyToDbDate(karachiDateKey(now));
}

export function todayDateKey(now: Date = new Date()): DateKey {
  return karachiDateKey(now);
}
