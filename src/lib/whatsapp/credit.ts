// WhatsApp credit (requirements 9): an order from the same phone within N days (setting, 7) after the batch was SENT is
// credited to WhatsApp. An order recorded as an agent's call sale (channel CALL) earns the agent's commission instead, so
// it is shown as "also called" and not counted as WhatsApp credit. Replacements, the older "Ordered" call orders, cancelled
// and returned orders never count. The control group is measured over the same window, so the real effect of messaging
// can be read. Calculated from the orders, never stored. Pure.

import type { OrderState } from "@/lib/ledger/order-state";

export type CreditOrder = { customerId: string; orderDate: Date; total: number; channel: string | null; state: OrderState; isReplacement: boolean; isSynthetic: boolean };
export type CreditItem = { customerId: string; isControl: boolean; removed: boolean };

export type CreditResult = {
  messaged: number;
  converted: number; // messaged customers with a credited order
  creditedOrders: number;
  revenue: number;
  conversionPct: number | null;
  alsoCalledOrders: number; // orders in the window that were agent call sales (not credited here)
  control: { customers: number; converted: number; conversionPct: number | null };
};

const pct = (n: number, d: number) => (d === 0 ? null : Math.round((n / d) * 1000) / 10);
const DAY = 86_400_000;

export function creditBatch(input: { items: readonly CreditItem[]; sentAt: Date; orders: readonly CreditOrder[]; creditDays: number }): CreditResult {
  const start = input.sentAt.getTime();
  const end = start + input.creditDays * DAY;
  const inWindow = (o: CreditOrder) => o.orderDate.getTime() > start && o.orderDate.getTime() <= end;
  const counts = (o: CreditOrder) => !o.isReplacement && !o.isSynthetic && o.state !== "CANCELLED" && o.state !== "RETURNED";

  const messaged = new Set(input.items.filter((i) => !i.isControl && !i.removed).map((i) => i.customerId));
  const control = new Set(input.items.filter((i) => i.isControl).map((i) => i.customerId));

  const credited = input.orders.filter((o) => messaged.has(o.customerId) && inWindow(o) && counts(o) && o.channel !== "CALL");
  const alsoCalled = input.orders.filter((o) => messaged.has(o.customerId) && inWindow(o) && counts(o) && o.channel === "CALL");
  const controlOrders = input.orders.filter((o) => control.has(o.customerId) && inWindow(o) && counts(o) && o.channel !== "CALL");

  const converted = new Set(credited.map((o) => o.customerId)).size;
  const controlConverted = new Set(controlOrders.map((o) => o.customerId)).size;
  return {
    messaged: messaged.size,
    converted,
    creditedOrders: credited.length,
    revenue: credited.reduce((sum, o) => sum + o.total, 0),
    conversionPct: pct(converted, messaged.size),
    alsoCalledOrders: alsoCalled.length,
    control: { customers: control.size, converted: controlConverted, conversionPct: pct(controlConverted, control.size) },
  };
}
