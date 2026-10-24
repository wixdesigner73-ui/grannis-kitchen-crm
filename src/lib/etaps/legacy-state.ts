// How the CRM's older orders (no invoice number) look to the new customer totals (docs/PLAN.md 5.8, 3.5).
// Until the backfill script has flagged them, the totals must not count an agent's "Ordered" outcome
// (source SEED) as a sale, must skip orders superseded by an etaps order, and must not call every old
// order "open" just because the new state column holds its default. Pure.

import type { LedgerOrderInput } from "@/lib/ledger/aggregates";
import type { OrderState } from "@/lib/ledger/order-state";

// The old free-text column: "DELIVERED" (the default and what the call form writes), or what Shopify
// sends ("fulfilled", "partial", "unfulfilled"). Anything unrecognised counts as delivered, which is what the
// old totals already assumed.
export function legacyDeliveryState(deliveryStatus: string | null | undefined): OrderState {
  const text = (deliveryStatus ?? "").trim().toLowerCase();
  if (text.includes("return") || text === "rto") return "RETURNED";
  if (text.includes("cancel")) return "CANCELLED";
  if (text === "unfulfilled" || text === "partial" || text === "pending" || text === "processing") return "OPEN";
  return "DELIVERED";
}

export type OrderRowForTotals = {
  id: string;
  orderDate: Date;
  totalAmount: number;
  invoiceNo: string | null;
  state: OrderState;
  deliveryStatus: string | null;
  source: string; // DataSource
  isSynthetic: boolean;
  isTest: boolean;
  isReplacement: boolean;
  deliveredAt: Date | null;
  supersededById: string | null;
};

// null = the order is not part of the customer's totals at all (superseded by an etaps order).
export function toLedgerOrderInput(row: OrderRowForTotals): LedgerOrderInput | null {
  if (row.supersededById) return null;
  return {
    id: row.id,
    orderDate: row.orderDate,
    deliveredAt: row.deliveredAt,
    totalAmount: row.totalAmount,
    state: row.invoiceNo ? row.state : legacyDeliveryState(row.deliveryStatus),
    isReplacement: row.isReplacement,
    isTest: row.isTest,
    isSynthetic: row.isSynthetic || row.source === "SEED",
  };
}
