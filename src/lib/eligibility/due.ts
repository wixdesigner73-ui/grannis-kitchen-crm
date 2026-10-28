// "Is this customer due to reorder?" (requirements 3 and 4). Timing only: the hard rules (Stop list, pauses, recent
// order ...) are in evaluate.ts so each can be explained and tested alone. Pure.
//
// A purchase is the orders from one phone within 24 hours (counted from the first). Replacements, test orders, the
// older "Ordered" call orders, cancelled and returned orders are not purchases, so a delivered replacement never
// resets the clock. A purchase is SETTLED when its status is final AND at least 17 days have passed, counted from the
// real delivery date when there is one. A customer with two or more purchases is due when their own average gap
// has passed since the last purchase; with one purchase, `firstReorderDays` after delivery.

import type { DueResult, EligibilityConfig, OrderFact } from "@/lib/eligibility/types";
import { groupPurchases } from "@/lib/ledger/purchase-groups";
import { isSettledForReorderTiming } from "@/lib/ledger/order-state";
import { addCalendarDays, daysBetweenDateKeys, karachiDateKey, type DateKey } from "@/lib/time";

const isPurchase = (o: OrderFact) => !o.isReplacement && !o.isSynthetic && o.state !== "CANCELLED" && o.state !== "RETURNED";

export function isDueForReorder(orders: readonly OrderFact[], now: Date, config: Pick<EligibilityConfig, "finalStatusBufferDays" | "firstReorderDays">): DueResult {
  const purchases = orders.filter(isPurchase);
  const groups = groupPurchases(
    purchases.map((o) => ({ id: o.id, customerKey: "customer", orderDate: o.orderDate, state: o.state, totalAmount: o.total, deliveredAt: o.deliveredAt })),
    { hours: 24 }
  );
  const none: DueResult = { due: false, reason: "NO_PURCHASE", dueOn: null, basis: null, cycleDays: null, detail: "No purchase on record yet, so there is no reorder timing." };
  if (groups.length === 0) return none;

  const last = groups[groups.length - 1];
  const deliveredAt = last.orders.reduce<Date | null>((latest, o) => {
    const d = purchases.find((p) => p.id === o.id)?.deliveredAt ?? null;
    return d && (!latest || d > latest) ? d : latest;
  }, null);
  const today = karachiDateKey(now);
  const base: DateKey = karachiDateKey(deliveredAt ?? last.lastOrderDate);

  // is the last purchase settled (final status and old enough)?
  if (!isSettledForReorderTiming({ state: last.status, orderDate: last.lastOrderDate, deliveredAt }, now, { bufferDays: config.finalStatusBufferDays })) {
    const earliest = addCalendarDays(base, config.finalStatusBufferDays);
    const final = last.status === "DELIVERED" || last.status === "RETURNED" || last.status === "CANCELLED";
    return {
      due: false, reason: "NOT_SETTLED", dueOn: null, basis: null, cycleDays: null,
      detail: final
        ? `The last purchase is ${last.status.toLowerCase()} but not yet ${config.finalStatusBufferDays} days old; reorder timing starts on ${earliest}.`
        : `The last purchase is still ${last.status === "UNMAPPED" ? "of unknown status" : last.status.toLowerCase()}; reorder timing waits for a final status and ${config.finalStatusBufferDays} days.`,
    };
  }

  let cycleDays: number | null = null;
  if (groups.length > 1) {
    const span = daysBetweenDateKeys(karachiDateKey(groups[0].firstOrderDate), karachiDateKey(groups[groups.length - 1].firstOrderDate));
    cycleDays = Math.max(1, Math.round(span / (groups.length - 1)));
  }
  const basis = cycleDays === null ? "FIRST_REORDER" : "CYCLE";
  const gap = cycleDays ?? config.firstReorderDays;
  const dueOn = addCalendarDays(base, gap);
  const due = today >= dueOn;
  return {
    due, reason: due ? "DUE" : "NOT_YET_DUE", dueOn, basis, cycleDays,
    detail:
      basis === "CYCLE"
        ? `Reorders about every ${gap} days (${groups.length} purchases); due on ${dueOn}.`
        : `One purchase so far, so the first reorder is expected ${gap} days after delivery; due on ${dueOn}.`,
  };
}
