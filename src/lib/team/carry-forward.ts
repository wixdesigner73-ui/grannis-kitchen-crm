// Carrying uncalled numbers forward (T-TEAM B2). An assignment that was not called stays with its agent on top of the
// next day's new numbers, for at most CARRY_FORWARD_MAX_WORKING_DAYS working days. Every morning each carried number is
// checked again: a number that is no longer allowed, or has been carried too long, or whose agent was deactivated, goes
// back to the pool. Nothing is deleted: the assignment is cancelled with a reason and the customer keeps their owner.
// Pure: dates are Karachi days and the agents' working calendar (src/lib/calendar.ts).

import { workingDaysBetween, type CalendarData } from "@/lib/calendar";
import type { DateKey } from "@/lib/time";

export type CarryReason = "AGENT_DEACTIVATED" | "CARRY_LIMIT" | "NO_LONGER_ELIGIBLE";

export const CARRY_REASON_LABELS: Record<CarryReason, string> = {
  AGENT_DEACTIVATED: "The agent was deactivated",
  CARRY_LIMIT: "Carried forward for too long",
  NO_LONGER_ELIGIBLE: "No longer allowed to be called",
};

export type CarryCustomer = {
  blacklisted: boolean;
  callingEligible: boolean;
  hasActiveStop: boolean; // an ACTIVE Stop list entry (exists once the rules are on)
  callPausedUntil: DateKey | null; // the first day they may be called again
  nextContactAt: Date | null; // when the customer is next due (a callback or a retry)
  lastOrderAt: Date | null; // the latest order, from any source
};

export type CarryInput = {
  assignDate: DateKey; // the day the number was first given
  today: DateKey;
  endOfToday: Date; // the moment today ends (Karachi)
  recentOrderCutoff: Date; // an order on or after this means "ordered recently"
  maxWorkingDays: number; // CARRY_FORWARD_MAX_WORKING_DAYS
  calendar: CalendarData;
  agentActive: boolean;
  customer: CarryCustomer;
};

export type CarryDecision = { keep: true } | { keep: false; reason: CarryReason; detail: string };

const AGENTS = { scope: "AGENTS" } as const;

// Why the customer may not be called today, or null when they may.
export function ineligibleBecause(input: Pick<CarryInput, "today" | "endOfToday" | "recentOrderCutoff" | "customer">): string | null {
  const c = input.customer;
  if (c.hasActiveStop) return "On the Stop list";
  if (c.blacklisted) return "On the Do Not Call list";
  if (!c.callingEligible) return "Not to be called";
  if (c.callPausedUntil !== null && input.today < c.callPausedUntil) return `Paused until ${c.callPausedUntil}`;
  if (c.lastOrderAt !== null && c.lastOrderAt >= input.recentOrderCutoff) return "Ordered recently";
  if (c.nextContactAt !== null && c.nextContactAt >= input.endOfToday) return "A callback or retry is set for a later day";
  return null;
}

export function decideCarry(input: CarryInput): CarryDecision {
  if (!input.agentActive) return { keep: false, reason: "AGENT_DEACTIVATED", detail: CARRY_REASON_LABELS.AGENT_DEACTIVATED };
  const blocked = ineligibleBecause(input);
  if (blocked) return { keep: false, reason: "NO_LONGER_ELIGIBLE", detail: blocked };
  const carried = workingDaysBetween(input.assignDate, input.today, AGENTS, input.calendar);
  if (carried > input.maxWorkingDays) {
    return { keep: false, reason: "CARRY_LIMIT", detail: `Carried for ${carried} working days (the limit is ${input.maxWorkingDays})` };
  }
  return { keep: true };
}

export type CarrySummary = { total: number; kept: number; returned: number; byReason: Record<CarryReason, number> };

export function summarizeCarry(decisions: readonly CarryDecision[]): CarrySummary {
  const byReason: Record<CarryReason, number> = { AGENT_DEACTIVATED: 0, CARRY_LIMIT: 0, NO_LONGER_ELIGIBLE: 0 };
  let kept = 0;
  for (const d of decisions) {
    if (d.keep) kept += 1;
    else byReason[d.reason] += 1;
  }
  return { total: decisions.length, kept, returned: decisions.length - kept, byReason };
}
