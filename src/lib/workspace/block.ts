// The safety check when a customer is opened (requirements 7B): hard blocks only. "Due for reorder" is not re-checked,
// because the list was already built by today's assignment. Pure.
import type { DateKey } from "@/lib/time";

export type BlockFacts = {
  context: "LIST" | "SEARCH"; // SEARCH = the agent looked this customer up, so only the Stop list stops them
  blacklisted: boolean;
  activeStopReason: string | null;
  pausedUntil: DateKey | null; // the day the pause ends (the customer is callable on that day)
  today: DateKey;
  orderedSinceListed: boolean; // a live order was recorded after this number was put on the list
  assignmentState: "PENDING" | "COMPLETED" | "NONE";
};

export function hardBlock(f: BlockFacts): string | null {
  if (f.activeStopReason) return "This customer is on the Stop list and cannot be called.";
  if (f.blacklisted) return "This customer is on the Do Not Call Again list and cannot be called.";
  if (f.context === "SEARCH") return null;
  if (f.pausedUntil && f.pausedUntil > f.today) return `This customer is paused until ${f.pausedUntil}.`;
  if (f.orderedSinceListed) return "This customer has ordered since the list was made.";
  if (f.assignmentState !== "PENDING") return "This number has already been worked.";
  return null;
}
