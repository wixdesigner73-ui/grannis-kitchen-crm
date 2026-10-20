// Purchase groups: orders from the same phone within 24 hours count as ONE purchase for
// reorder timing (requirements 4, owner answer Q4: measured from the FIRST order of the
// group). Revenue and commission still use every order; only timing uses the group.
// Pure functions: no database.

import { isFinalState, type OrderState } from "@/lib/ledger/order-state";

export type GroupableOrder = {
  id: string;
  customerKey: string; // the customer's identity (E.164 phone)
  orderDate: Date;
  state: OrderState;
  totalAmount: number;
  isReplacement?: boolean;
  isTest?: boolean;
  isSynthetic?: boolean;
  deliveredAt?: Date | null;
};

export type PurchaseGroup = {
  customerKey: string;
  orders: GroupableOrder[]; // oldest first
  firstOrderDate: Date;
  lastOrderDate: Date;
  status: OrderState; // see groupStatus
  totalAmount: number;
  // The latest order of the group that is not cancelled or returned: when the customer last
  // really bought. null if every order in the group was cancelled or returned.
  lastCountableOrderDate: Date | null;
};

const HOUR_MS = 3_600_000;

// Replacements, test orders and the CRM's old call-created orders are never part of a purchase.
export function isGroupable(order: GroupableOrder): boolean {
  return !order.isReplacement && !order.isTest && !order.isSynthetic;
}

// The status of a purchase made of several orders. It is settled only when EVERY order is:
//   any OPEN -> OPEN, else any SHIPPED -> SHIPPED, else any UNMAPPED -> UNMAPPED,
//   else (all final) any DELIVERED -> DELIVERED, else any RETURNED -> RETURNED, else CANCELLED.
export function groupStatus(states: readonly OrderState[]): OrderState {
  if (states.length === 0) return "UNMAPPED";
  for (const state of ["OPEN", "SHIPPED", "UNMAPPED"] as const) {
    if (states.includes(state)) return state;
  }
  if (states.every(isFinalState)) {
    for (const state of ["DELIVERED", "RETURNED"] as const) {
      if (states.includes(state)) return state;
    }
    return "CANCELLED";
  }
  return "UNMAPPED";
}

// Groups each customer's orders. A new group starts when an order is MORE than `hours`
// after the first order of the current group (exactly `hours` still counts as the same
// purchase). The result is sorted by customer, then by time, so it is deterministic.
export function groupPurchases(orders: readonly GroupableOrder[], options: { hours?: number } = {}): PurchaseGroup[] {
  const windowMs = (options.hours ?? 24) * HOUR_MS;

  const byCustomer = new Map<string, GroupableOrder[]>();
  for (const order of orders) {
    if (!isGroupable(order)) continue;
    const list = byCustomer.get(order.customerKey) ?? [];
    list.push(order);
    byCustomer.set(order.customerKey, list);
  }

  const groups: PurchaseGroup[] = [];
  for (const customerKey of [...byCustomer.keys()].sort()) {
    const sorted = [...byCustomer.get(customerKey)!].sort(
      (a, b) => a.orderDate.getTime() - b.orderDate.getTime() || a.id.localeCompare(b.id)
    );
    let current: GroupableOrder[] = [];
    const flush = () => {
      if (current.length === 0) return;
      const countable = current.filter((o) => o.state !== "CANCELLED" && o.state !== "RETURNED");
      groups.push({
        customerKey,
        orders: current,
        firstOrderDate: current[0].orderDate,
        lastOrderDate: current[current.length - 1].orderDate,
        status: groupStatus(current.map((o) => o.state)),
        totalAmount: current.reduce((sum, o) => sum + o.totalAmount, 0),
        lastCountableOrderDate: countable.length > 0 ? countable[countable.length - 1].orderDate : null,
      });
      current = [];
    };
    for (const order of sorted) {
      if (current.length > 0 && order.orderDate.getTime() - current[0].orderDate.getTime() > windowMs) flush();
      current.push(order);
    }
    flush();
  }
  return groups;
}
