// Order status handling for the etaps ledger (docs/PLAN.md section 5.8, requirements 3 and 4).
// Pure functions: no database, no framework. The words below come from the real etaps
// reports (Received, Shipped, Delivered, Returned, Cancelled; the template also lists On Hold).

import { daysBetweenDateKeys, karachiDateKey } from "@/lib/time";

export const ORDER_STATES = ["OPEN", "SHIPPED", "DELIVERED", "RETURNED", "CANCELLED", "UNMAPPED"] as const;
export type OrderState = (typeof ORDER_STATES)[number];

// The initial status-word map (lower case). The manager can add words in the app
// (the OrderStatusMap table); a word that is not in the map is UNMAPPED, never guessed.
export const DEFAULT_STATUS_WORDS: Readonly<Record<string, OrderState>> = {
  received: "OPEN",
  "on hold": "OPEN",
  shipped: "SHIPPED",
  delivered: "DELIVERED",
  returned: "RETURNED",
  cancelled: "CANCELLED",
};

export function normaliseStatusWord(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw.trim().replace(/\s+/g, " ").toLowerCase();
}

export type MappedStatus = { state: OrderState; known: boolean; word: string };

export function mapStatusWord(raw: unknown, map: Readonly<Record<string, OrderState>> = DEFAULT_STATUS_WORDS): MappedStatus {
  const word = normaliseStatusWord(raw);
  if (word !== "" && Object.prototype.hasOwnProperty.call(map, word)) {
    return { state: map[word], known: true, word };
  }
  return { state: "UNMAPPED", known: false, word };
}

export const FINAL_STATES: ReadonlySet<OrderState> = new Set<OrderState>(["DELIVERED", "RETURNED", "CANCELLED"]);

// Delivered, returned and cancelled are final. UNMAPPED is not: an unknown word never counts as a decision.
export function isFinalState(state: OrderState): boolean {
  return FINAL_STATES.has(state);
}

// Whole Karachi calendar days from `from` to `now` (0 on the same day, never negative).
export function ageInDays(from: Date, now: Date): number {
  return Math.max(0, daysBetweenDateKeys(karachiDateKey(from), karachiDateKey(now)));
}

export type ReorderReadinessMode =
  | "FINAL_OR_BUFFER" // requirements section 3 wording: "waits for a final status OR the 17-day buffer"
  | "FINAL_AND_BUFFER"; // DEFAULT, section 4: "until the last order is final AND at least about 17 days old"

export type TimingOrder = { state: OrderState; orderDate: Date; deliveredAt?: Date | null };

// Is this order settled enough to start the reorder clock? The age counts from the real
// delivery date when there is one (the template: "starts the reorder clock from the real
// delivery date"), otherwise from the order date. The two requirement wordings differ, so
// the mode is a parameter; the Owner chose FINAL_AND_BUFFER (section 4) as the default.
export function isSettledForReorderTiming(
  order: TimingOrder,
  now: Date,
  options: { bufferDays?: number; mode?: ReorderReadinessMode } = {}
): boolean {
  const bufferDays = options.bufferDays ?? 17;
  const mode = options.mode ?? "FINAL_AND_BUFFER";
  const age = ageInDays(order.deliveredAt ?? order.orderDate, now);
  const final = isFinalState(order.state);
  return mode === "FINAL_AND_BUFFER" ? final && age >= bufferDays : final || age >= bufferDays;
}

// Orders that are still not final after this many days go on the manager's "check this" list.
export function needsManagerCheck(order: { state: OrderState; orderDate: Date }, now: Date, alertDays = 14): boolean {
  return !isFinalState(order.state) && ageInDays(order.orderDate, now) >= alertDays;
}
