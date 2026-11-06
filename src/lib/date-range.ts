import { addCalendarDays, formatDateKey, isValidDateKey, karachiDateKey, karachiDayRange, parseDateKey, startOfKarachiDay } from "@/lib/time";

export type DateRangeKey = "today" | "yesterday" | "7d" | "month" | "lastMonth" | "all" | "custom";

// "all" starts here: before the first sale the CRM could hold.
const ALL_TIME_START_KEY = "2000-01-01";

// Shared by the call-activity browser and every dashboard card that links
// into it, so "today" always means the same thing everywhere: the Karachi
// business day, as an exact [start, end) range of moments. `from` and `to`
// are calendar days ("2026-10-17") from the page's date inputs; `to` is inclusive.
// "month" is the 1st of this Karachi month up to the end of today; "lastMonth" is the whole month before it;
// "all" is everything up to the end of today.
export function resolveDateRange(
  range: DateRangeKey,
  from?: string,
  to?: string,
  now: Date = new Date()
): { start: Date; end: Date } {
  const todayKey = karachiDateKey(now);
  const today = karachiDayRange(todayKey);

  if (range === "yesterday") {
    return karachiDayRange(addCalendarDays(todayKey, -1));
  }
  if (range === "7d") {
    return { start: startOfKarachiDay(addCalendarDays(todayKey, -6)), end: today.end };
  }
  if (range === "month" || range === "lastMonth") {
    const { year, month } = parseDateKey(todayKey);
    const thisMonthStart = formatDateKey(year, month, 1);
    if (range === "month") return { start: startOfKarachiDay(thisMonthStart), end: today.end };
    const lastMonthStart = month === 1 ? formatDateKey(year - 1, 12, 1) : formatDateKey(year, month - 1, 1);
    return { start: startOfKarachiDay(lastMonthStart), end: startOfKarachiDay(thisMonthStart) };
  }
  if (range === "all") {
    return { start: startOfKarachiDay(ALL_TIME_START_KEY), end: today.end };
  }
  if (range === "custom") {
    if ((from && !isValidDateKey(from)) || (to && !isValidDateKey(to))) return today;
    const fromKey = from || todayKey;
    const start = startOfKarachiDay(fromKey);
    const end = to ? karachiDayRange(to).end : today.end;
    if (end <= start) return today;
    return { start, end };
  }
  return today;
}
