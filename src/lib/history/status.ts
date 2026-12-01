// T-HISTORY: one order state from the three status columns of the history files (Order status + Shipping status
// + Ops status). The table below is the one the owner approved; the rules run in order and the first that matches
// wins. A word that is not in the table is HELD (listed for the manager), never guessed. Pure.

import type { OrderState } from "@/lib/ledger/order-state";

export type HistoryState = Exclude<OrderState, "UNMAPPED">;
export type SkipReason = "DRAFT" | "MERGED" | "DUPLICATE";

export type HistoryStatus =
  | { kind: "SKIP"; reason: SkipReason; rule: number }
  | { kind: "STATE"; state: HistoryState; rule: number }
  | { kind: "HELD"; word: string };

const norm = (v: unknown) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ").toLowerCase() : "");

const SHIP_DELIVERED = ["delivered"];
const SHIP_RETURNED = ["returned", "return pending", "return in progress"];
const SHIP_SHIPPED = ["dispatched", "in transit", "out for delivery", "picked by courier", "attempted", "shipper advice", "waiting for advice"];
const SHIP_OPEN = ["shipment booked", "ordered", "hold"];
const OPS_RETURNED = ["returned", "return_pending"];
const OPS_SHIPPED = ["dispatched", "in_transit", "out_for_delivery"];

export function classifyHistoryStatus(orderStatus: unknown, shippingStatus: unknown, opsStatus: unknown): HistoryStatus {
  const os = norm(orderStatus);
  const ss = norm(shippingStatus);
  const ops = norm(opsStatus);
  if (os === "draft") return { kind: "SKIP", reason: "DRAFT", rule: 1 };
  if (os === "merged" || ss === "merged") return { kind: "SKIP", reason: "MERGED", rule: 2 };
  if (ss === "duplicate") return { kind: "SKIP", reason: "DUPLICATE", rule: 2 };
  if (os === "canceled" || os === "cancelled") return { kind: "STATE", state: "CANCELLED", rule: 3 };
  if (SHIP_DELIVERED.includes(ss)) return { kind: "STATE", state: "DELIVERED", rule: 4 };
  if (SHIP_RETURNED.includes(ss)) return { kind: "STATE", state: "RETURNED", rule: 5 };
  if (ss === "cancelled") return { kind: "STATE", state: "CANCELLED", rule: 6 };
  if (SHIP_SHIPPED.includes(ss)) return { kind: "STATE", state: "SHIPPED", rule: 7 };
  if (SHIP_OPEN.includes(ss)) return { kind: "STATE", state: "OPEN", rule: 8 };
  if (ss === "") {
    if (ops === "delivered") return { kind: "STATE", state: "DELIVERED", rule: 9 };
    if (OPS_RETURNED.includes(ops)) return { kind: "STATE", state: "RETURNED", rule: 9 };
    if (OPS_SHIPPED.includes(ops)) return { kind: "STATE", state: "SHIPPED", rule: 9 };
    return { kind: "STATE", state: "OPEN", rule: 9 };
  }
  return { kind: "HELD", word: ss };
}

// The table as it is shown to the owner on the preview.
export const STATUS_RULES: readonly { rule: number; when: string; result: string }[] = [
  { rule: 1, when: "Order status is draft", result: "Skip (draft)" },
  { rule: 2, when: "Order status is merged, or Shipping status is merged or duplicate", result: "Skip (merged / duplicate)" },
  { rule: 3, when: "Order status is canceled or cancelled", result: "CANCELLED" },
  { rule: 4, when: "Shipping status is delivered", result: "DELIVERED" },
  { rule: 5, when: "Shipping status is returned, Return Pending or Return in Progress", result: "RETURNED" },
  { rule: 6, when: "Shipping status is cancelled", result: "CANCELLED" },
  { rule: 7, when: "Shipping status is dispatched, In Transit, out for delivery, Picked By Courier, attempted, shipper advice or waiting for advice", result: "SHIPPED" },
  { rule: 8, when: "Shipping status is shipment booked, ordered or hold", result: "OPEN" },
  { rule: 9, when: "Shipping status is blank: Ops status decides (delivered, returned / return_pending, dispatched / in_transit / out_for_delivery, otherwise OPEN)", result: "DELIVERED / RETURNED / SHIPPED / OPEN" },
  { rule: 10, when: "Any other shipping word", result: "Held for the manager, never guessed" },
];
