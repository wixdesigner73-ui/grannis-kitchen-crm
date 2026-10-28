// The operator's duty calendar (requirements 7C and 9): the weekly hours and the closures stored in the database become the
// data the pure calendar functions (src/lib/calendar.ts) work on. Without any rows the built-in default applies: every day
// including Sunday, 09:00 to 18:00. Pure.

import { dutyFor, type CalendarData, type Closure, type DutyRule } from "@/lib/calendar";
import { dbDateToDateKey, type DateKey } from "@/lib/time";

type ScheduleRow = { scope: "AGENTS" | "WHATSAPP" | "USER"; userId: string | null; weekday: number; isWorking: boolean; startMinute: number; endMinute: number };
type ClosureRow = { scope: "AGENTS" | "WHATSAPP" | "USER"; userId: string | null; date: Date; kind: Closure["kind"]; startMinute: number | null; endMinute: number | null; label: string | null };

export function toCalendarData(schedules: readonly ScheduleRow[], closures: readonly ClosureRow[]): CalendarData {
  return {
    schedules: schedules.map<DutyRule>((s) => ({ scope: s.scope, userId: s.userId, weekday: s.weekday, isWorking: s.isWorking, startMinute: s.startMinute, endMinute: s.endMinute })),
    closures: closures.map<Closure>((c) => ({ scope: c.scope, userId: c.userId, dateKey: dbDateToDateKey(c.date), kind: c.kind, startMinute: c.startMinute, endMinute: c.endMinute, label: c.label })),
  };
}

export const scheduleKeyFor = (scope: string, userId: string | null, weekday: number) => `${scope}:${userId ?? "-"}:${weekday}`;

export function timeToMinutes(text: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(text.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  return h <= 24 && min <= 59 && h * 60 + min <= 24 * 60 ? h * 60 + min : null;
}

export const minutesToTime = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

// May the file be made on this day? The operator's own calendar decides; on a day off the customers simply roll to the
// next working day.
export function canMakeFileOn(day: DateKey, data: CalendarData): { ok: true; startMinute: number; endMinute: number } | { ok: false; reason: string } {
  const duty = dutyFor({ scope: "WHATSAPP" }, day, data);
  if (duty.working) return { ok: true, startMinute: duty.startMinute, endMinute: duty.endMinute };
  const why: Record<string, string> = {
    GROUP_HOLIDAY: "a holiday on the operator's calendar",
    USER_OFF: "the operator's day off",
    GROUP_SCHEDULE: "not a working day on the operator's calendar",
    USER_SCHEDULE: "not a working day on the operator's calendar",
    DEFAULT_SCHEDULE: "not a working day on the operator's calendar",
  };
  return { ok: false, reason: `${day} is ${why[duty.reason] ?? "not a working day"}. The file is made only on the operator's working days; the customers roll to the next working day.` };
}
