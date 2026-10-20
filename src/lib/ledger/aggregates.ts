// Customer totals from etaps orders (docs/PLAN.md section 5.8). This is the NEW definition,
// written beside the old src/lib/customer-aggregates.ts (which stays in use until the ledger
// switch is turned on). Pure: it takes a customer's orders and returns the numbers.
//
// Countable order = not a test, not a replacement, not one of the CRM's old call-created
// orders, and not cancelled or returned. Only countable orders count towards totals; the
// reorder cycle uses purchase groups (orders within 24 hours are one purchase).

import { addCalendarDays, daysBetweenDateKeys, karachiDateKey, startOfKarachiDay } from "@/lib/time";
import { isFinalState, type OrderState } from "@/lib/ledger/order-state";
import { groupPurchases } from "@/lib/ledger/purchase-groups";

export type LedgerOrderInput = {
  id: string;
  orderDate: Date;
  deliveredAt?: Date | null;
  totalAmount: number;
  state: OrderState;
  isReplacement: boolean;
  isTest: boolean;
  isSynthetic: boolean;
};

export type CustomerAggregates = {
  totalOrders: number; // countable orders
  purchases: number; // countable purchases (24-hour groups)
  lifetimeValue: number;
  averageOrderValue: number;
  firstOrderDate: Date | null;
  lastOrderDate: Date | null; // the latest countable order
  averageReorderDays: number | null;
  expectedReorderDate: Date | null;
  deliverySuccessRate: number | null; // delivered / (delivered + returned), per cent
  // For the "who may be contacted" rules (every real order counts there, whatever its state):
  lastOrderAnyDate: Date | null;
  lastOrderState: OrderState | null;
  hasOpenOrder: boolean;
};

export function isRealOrder(order: Pick<LedgerOrderInput, "isTest" | "isSynthetic">): boolean {
  return !order.isTest && !order.isSynthetic;
}

export function isCountableOrder(order: LedgerOrderInput): boolean {
  return isRealOrder(order) && !order.isReplacement && order.state !== "CANCELLED" && order.state !== "RETURNED";
}

const sortByDate = <T extends { orderDate: Date; id: string }>(list: T[]) =>
  [...list].sort((a, b) => a.orderDate.getTime() - b.orderDate.getTime() || a.id.localeCompare(b.id));

export function computeCustomerAggregates(orders: readonly LedgerOrderInput[], options: { mergeHours?: number } = {}): CustomerAggregates {
  const real = sortByDate(orders.filter(isRealOrder));
  const countable = sortByDate(orders.filter(isCountableOrder));

  const totalOrders = countable.length;
  const lifetimeValue = countable.reduce((sum, o) => sum + o.totalAmount, 0);

  // Purchase groups of the countable orders (timing only).
  const groups = groupPurchases(
    countable.map((o) => ({ id: o.id, customerKey: "customer", orderDate: o.orderDate, state: o.state, totalAmount: o.totalAmount })),
    { hours: options.mergeHours ?? 24 }
  );

  let averageReorderDays: number | null = null;
  let expectedReorderDate: Date | null = null;
  if (groups.length > 1) {
    const span = daysBetweenDateKeys(karachiDateKey(groups[0].firstOrderDate), karachiDateKey(groups[groups.length - 1].firstOrderDate));
    averageReorderDays = Math.round(span / (groups.length - 1));
  }
  if (averageReorderDays !== null && groups.length > 0) {
    const lastKey = karachiDateKey(groups[groups.length - 1].lastOrderDate);
    expectedReorderDate = startOfKarachiDay(addCalendarDays(lastKey, averageReorderDays));
  }

  const delivered = real.filter((o) => !o.isReplacement && o.state === "DELIVERED").length;
  const returned = real.filter((o) => !o.isReplacement && o.state === "RETURNED").length;
  const deliverySuccessRate = delivered + returned > 0 ? Math.round((delivered / (delivered + returned)) * 10_000) / 100 : null;

  const latestReal = real.length > 0 ? real[real.length - 1] : null;

  return {
    totalOrders,
    purchases: groups.length,
    lifetimeValue,
    averageOrderValue: totalOrders > 0 ? lifetimeValue / totalOrders : 0,
    firstOrderDate: countable.length > 0 ? countable[0].orderDate : null,
    lastOrderDate: countable.length > 0 ? countable[countable.length - 1].orderDate : null,
    averageReorderDays,
    expectedReorderDate,
    deliverySuccessRate,
    lastOrderAnyDate: latestReal ? latestReal.orderDate : null,
    lastOrderState: latestReal ? latestReal.state : null,
    hasOpenOrder: real.some((o) => !isFinalState(o.state)),
  };
}
