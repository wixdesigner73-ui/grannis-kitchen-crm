// The one line under the customer's name: why this number is on today's list (requirements 7B). Pure.
import type { QueueGroup } from "@/lib/workspace/queue";

const DAY = 86_400_000;
const daysBetween = (from: Date, to: Date) => Math.max(0, Math.floor((to.getTime() - from.getTime()) / DAY));

export function reasonLine(input: {
  group: QueueGroup | "SEARCH";
  now: Date;
  callbackDueAt: Date | null;
  carriedFrom: string | null; // a short day text such as "4 Nov"
  averageReorderDays: number | null;
  lastOrderDate: Date | null;
  leadCategoryLabel: string | null;
}): string {
  const parts: string[] = [];
  if (input.group === "CALLBACK") {
    parts.push(input.callbackDueAt && input.callbackDueAt.getTime() > input.now.getTime() ? "Callback due later today" : "Callback due now");
  } else if (input.group === "CARRIED") {
    parts.push(input.carriedFrom ? `Carried forward from ${input.carriedFrom}` : "Carried forward");
  } else if (input.group === "SEARCH") {
    parts.push("Found by search, not on your list");
  }

  if (input.lastOrderDate) {
    const since = daysBetween(input.lastOrderDate, input.now);
    const cycle = input.averageReorderDays && input.averageReorderDays > 0 ? Math.round(input.averageReorderDays) : null;
    parts.push(cycle ? `usually reorders every ${cycle} days, last order ${since} days ago` : `last order ${since} days ago`);
  } else if (parts.length === 0 && input.leadCategoryLabel) {
    parts.push(input.leadCategoryLabel);
  } else {
    parts.push("no orders yet");
  }
  const line = parts.join(" · ");
  return line.charAt(0).toUpperCase() + line.slice(1);
}
