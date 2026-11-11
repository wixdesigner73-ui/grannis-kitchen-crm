// T-HISTORY: the small business rules of the history import. Pure; every number is passed in (they are Settings).

import { addCalendarDays, daysBetweenDateKeys, karachiDateKey, type DateKey } from "@/lib/time";

// Channel from the invoice: #123456 = website; 2026/12345 = manual (call, CSR or WhatsApp, not known from the file).
export type InvoiceKind = "WEBSITE" | "MANUAL" | "OTHER";
export function invoiceKind(invoice: unknown): InvoiceKind {
  const t = typeof invoice === "string" ? invoice.trim() : "";
  if (/^#\d+$/.test(t)) return "WEBSITE";
  if (/^\d{4}\/\d+$/.test(t)) return "MANUAL";
  return "OTHER";
}

// A draft is not a sale, but a buyer whose order is still a draft may be real: that customer is not contacted until
// `blockDays` after the draft's OWN date (owner rule, 12 Nov 2026; the same for the history and the daily files).
// Only drafts from the last `windowDays` days are looked at. Returns the first day contact is allowed again, or null
// when that day has already passed (nothing to block).
export function draftBlockUntil(draftDate: Date, today: DateKey, windowDays: number, blockDays: number): DateKey | null {
  const draftDay = karachiDateKey(draftDate);
  const age = daysBetweenDateKeys(draftDay, today);
  if (age < 0 || age >= windowDays) return null;
  const until = addCalendarDays(draftDay, blockDays);
  return until > today ? until : null;
}

// Keep a pause that already ends later; otherwise use the new one. Day keys compare as text.
export function laterDay(existing: DateKey | null, proposed: DateKey | null): DateKey | null {
  if (!existing) return proposed;
  if (!proposed) return existing;
  return proposed > existing ? proposed : existing;
}

// A customer created by the import enters the lists on their expected reorder date, so lists fill gradually.
// expectedReorderDate comes from the customer's own cycle (two or more purchases); with one purchase it is the last
// delivered order plus the first-reorder setting. No delivered order: no date (they are not due).
export function newCustomerNextContact(input: { expectedReorderDate: Date | null; lastDeliveredAt: Date | null; firstReorderDays: number }): Date | null {
  if (input.expectedReorderDate) return input.expectedReorderDate;
  if (!input.lastDeliveredAt) return null;
  return new Date(input.lastDeliveredAt.getTime() + input.firstReorderDays * 86_400_000);
}

// How many of the given dates fall in each of the next `weeks` weeks from `fromDay` (week 1 = days 0..6); dates that are
// already past count in week 1.
export function dueByWeek(dates: readonly Date[], fromDay: DateKey, weeks: number): number[] {
  const out = Array.from({ length: weeks }, () => 0);
  for (const d of dates) {
    const days = Math.max(0, daysBetweenDateKeys(fromDay, karachiDateKey(d)));
    const w = Math.floor(days / 7);
    if (w < weeks) out[w]++;
  }
  return out;
}

// Orders still marked in progress after this many days are "stale" (probably delivered or failed but never updated).
export function isStaleInProgress(order: { state: string; orderDate: Date }, today: DateKey, staleDays: number): boolean {
  if (order.state !== "OPEN" && order.state !== "SHIPPED") return false;
  return daysBetweenDateKeys(karachiDateKey(order.orderDate), today) > staleDays;
}
