import { addCalendarDays, isValidDateKey, karachiDateKey, karachiDayRange, startOfKarachiDay } from "@/lib/time";

export type DateRangeKey = "today" | "yesterday" | "7d" | "custom";

// Shared by the call-activity browser and every dashboard card that links
// into it, so "today" always means the same thing everywhere: the Karachi
// business day, as an exact [start, end) range of moments. `from` and `to`
// are calendar days ("2026-10-17") from the page's date inputs; `to` is inclusive.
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
