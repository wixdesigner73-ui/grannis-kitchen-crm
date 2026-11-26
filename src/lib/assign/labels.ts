// T-ASSIGN: plain words for the assigned-numbers record, the queue explanation and the dashboard banner. Pure.

import { dateKeyWeekday, daysBetweenDateKeys, type DateKey } from "@/lib/time";

export type AssignmentRowFacts = {
  source: string | null; // ENGINE | MANUAL | MOVED | null (older)
  olderManual: boolean; // an older manual assignment found in the audit log
  assignDay: DateKey;
  status: string; // PENDING | COMPLETED | CANCELLED
  endReason: string | null;
  completedDay: DateKey | null;
  today: DateKey;
};

export function howAssigned(r: AssignmentRowFacts): { label: string; carriedDays: number } {
  const endDay = r.completedDay ?? r.today;
  const carriedDays = r.status === "CANCELLED" ? 0 : Math.max(0, daysBetweenDateKeys(r.assignDay, endDay));
  if (r.source === "MOVED") return { label: "Moved", carriedDays };
  if (r.source === "MANUAL" || (r.source === null && r.olderManual)) return { label: "Manual", carriedDays };
  return { label: carriedDays > 0 && r.status !== "COMPLETED" ? "Carried forward" : "Daily engine", carriedDays };
}

export const END_REASON_LABELS: Record<string, string> = {
  CARRY_LIMIT: "over the carry-forward limit",
  NO_LONGER_ELIGIBLE: "no longer allowed",
  AGENT_DEACTIVATED: "the agent was deactivated",
  MOVED: "moved to another agent",
  REASSIGNED: "given to another agent",
  UNASSIGNED: "taken off the agent",
};

export function statusLabel(status: string, endReason: string | null): string {
  if (status === "PENDING") return "Pending";
  if (status === "COMPLETED") return "Called";
  if (endReason === "MOVED") return "Moved to another agent";
  return `Returned to pool${endReason ? ` (${END_REASON_LABELS[endReason] ?? endReason})` : ""}`;
}

// Monday to Saturday are working days (the agents' calendar until the duty calendar exists).
export const isWorkingDay = (day: DateKey) => dateKeyWeekday(day) !== 6;

export type QueueExplainInput = {
  newToday: number;
  carried: number; // carried numbers shown
  carriedHidden: number; // carried numbers that the page hid (over the limit, no longer allowed)
  agentActive: boolean;
  onDuty: boolean;
  runToday: boolean;
  workingDay: boolean;
  workingDaysLimit: number;
};

// What the agent is told when there is nothing in front of them. Null when there is something to work on.
export function explainEmptyQueue(i: QueueExplainInput): string | null {
  if (i.newToday > 0 || i.carried > 0) return null;
  if (!i.workingDay) return "Today is a day off: there are no numbers to call.";
  if (!i.agentActive) return "Your account is not active, so no numbers are assigned to you. Ask your manager.";
  if (!i.onDuty) return "You are marked off duty today, so no new numbers were assigned to you. Ask your manager if this is a mistake.";
  if (!i.runToday) return "No numbers assigned yet today: ask your manager to run the daily assignment.";
  if (i.carriedHidden > 0) return `Your older numbers went back to the pool (after ${i.workingDaysLimit} working days or because they are no longer allowed), and no new numbers reached you today. Ask your manager to top you up.`;
  return "Today's assignment ran but no numbers reached you. Ask your manager to top you up.";
}

export type BannerInput = {
  workingDay: boolean;
  runToday: boolean;
  agentsWithoutNumbers: string[];
  // T-SCHEDULE (all optional, so the screens that do not know about the scheduler behave as before)
  autoMode?: boolean; // the automatic switch is ON
  overdue?: boolean; // the run time (plus a short grace) has passed
  runTime?: string; // "08:30"
  failure?: { when: string; message: string } | null; // the latest automatic run failed and no good run happened after it
};

export type BannerKind = "FAILED" | "NOT_RUN" | "MISSING_AGENTS";

// What the Owner and Manager see on the dashboard. Red = something is wrong that a person must look at (the automatic run failed, or it
// should have run and did not); amber = a normal reminder.
export function assignmentBanner(i: BannerInput): { kind: BannerKind; tone: "red" | "amber"; text: string } | null {
  // a failed automatic run shows on any day, until the next good run (by the scheduler or by hand)
  if (i.failure) {
    const why = i.failure.message ? ` (${i.failure.message.slice(0, 120)})` : "";
    return { kind: "FAILED", tone: "red", text: `The automatic daily assignment failed on ${i.failure.when}${why}. It tries again every 10 minutes; you can also press Run now.` };
  }
  if (!i.workingDay) return null;
  if (!i.runToday) {
    if (i.autoMode && i.overdue) {
      return { kind: "NOT_RUN", tone: "red", text: `The automatic daily assignment did not run at ${i.runTime ?? "the set time"}, so agents have no new numbers. Press Run now, and check the scheduler in Railway.` };
    }
    return { kind: "NOT_RUN", tone: "amber", text: "Today's daily assignment has not been run yet, so agents have no new numbers." };
  }
  if (i.agentsWithoutNumbers.length > 0) {
    const names = i.agentsWithoutNumbers.slice(0, 5).join(", ") + (i.agentsWithoutNumbers.length > 5 ? ` and ${i.agentsWithoutNumbers.length - 5} more` : "");
    return { kind: "MISSING_AGENTS", tone: "amber", text: `${i.agentsWithoutNumbers.length} active agent${i.agentsWithoutNumbers.length === 1 ? " has" : "s have"} no new numbers today (${names}). Top them up.` };
  }
  return null;
}

// Remaining for the Daily Assignments screen: what is still open today; for a past day, what was assigned and not called that day.
export function remainingFor(input: { isToday: boolean; pendingNow: number; assigned: number; used: number }): number {
  return input.isToday ? input.pendingNow : Math.max(0, input.assigned - input.used);
}
