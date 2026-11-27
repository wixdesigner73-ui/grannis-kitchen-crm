import { dutyFor, type DutyReason } from "@/lib/calendar";
import { toCalendarData } from "@/lib/whatsapp/calendar-data";
import { dbDateToDateKey, type DateKey } from "@/lib/time";

// Is this Karachi day a working day for the AGENTS' calendar? (docs/PLAN.md section 10, requirements 7C.) Pure: the rows are passed in.
// The group's weekly hours decide first (with no rows the built-in default applies: Monday to Saturday, Sunday off); a group closure for
// that exact date then overrides it: HOLIDAY, LEAVE and DAY_OFF mean nobody works, a SHORT_SHIFT keeps the day a working day.
// One person's own leave does not stop the group (the daily run already skips an agent who is off duty).
// Only rows of the AGENTS scope count: the WhatsApp operator's calendar never affects the agents.

export type AgentScheduleRow = { scope: "AGENTS" | "WHATSAPP" | "USER"; userId: string | null; weekday: number; isWorking: boolean; startMinute: number; endMinute: number };
export type AgentClosureRow = { scope: "AGENTS" | "WHATSAPP" | "USER"; userId: string | null; date: Date; kind: "HOLIDAY" | "LEAVE" | "DAY_OFF" | "SHORT_SHIFT"; startMinute: number | null; endMinute: number | null; label: string | null };

export type AgentDay = { working: boolean; reason: DutyReason; label: string | null };

const REASON_TEXT: Partial<Record<DutyReason, string>> = {
  GROUP_HOLIDAY: "a holiday or closure on the agents' calendar",
  GROUP_SCHEDULE: "not a working day on the agents' calendar",
  DEFAULT_SCHEDULE: "a day off (Sunday)",
};

export function agentDay(day: DateKey, schedules: readonly AgentScheduleRow[], closures: readonly AgentClosureRow[]): AgentDay {
  const data = toCalendarData(schedules, closures);
  const duty = dutyFor({ scope: "AGENTS" }, day, data);
  const label = closures.find((c) => c.scope === "AGENTS" && !c.userId && dbDateToDateKey(c.date) === day)?.label ?? null;
  return { working: duty.working, reason: duty.reason, label };
}

export function dayOffText(d: AgentDay): string {
  const base = REASON_TEXT[d.reason] ?? "not a working day";
  return d.label ? `${base} (${d.label})` : base;
}
