// Matching the CRM's older orders (which have no invoice number) to etaps rows (docs/PLAN.md 3.5).
// Nothing is applied here: the result feeds a preview screen (T8) where the manager confirms. Pure.
//
// THE EXACT MATCHING RULE. A legacy order and an etaps row match only if ALL of these hold:
//   1. the same customer: the same E.164 phone number (both known);
//   2. the same Karachi calendar day of the order date;
//   3. the same total, to the paisa (no tolerance);
//   4. the etaps row is not a replacement.
// A match counts only if it is one-to-one: the legacy order has exactly one such etaps row AND that row
// has exactly one such legacy order. Anything else is AMBIGUOUS and is only listed.
//
// What happens to a match depends on the kind of legacy order:
//   - imported from a file or Shopify (CSV, SHOPIFY): it ADOPTS the invoice number (so the etaps row
//     updates this order instead of adding a duplicate), unless the invoice already exists as an etaps
//     order, in which case the legacy order is SUPERSEDED by it;
//   - created by an agent's "Ordered" call outcome (SEED, or flagged synthetic): it is only ever
//     SUPERSEDED, never adopted, because its total and items were typed by an agent, not taken from etaps.
// A legacy order with no match is UNMATCHED and listed for the manager, with "near misses" (same customer
// and day but another total, or same total within one day) so a human can confirm. Nothing is silently
// dropped and nothing is counted twice.

import { karachiDateKey, addCalendarDays } from "@/lib/time";

export type LegacyOrder = {
  id: string;
  customerPhoneE164: string | null;
  orderDate: Date;
  total: number;
  source: "SEED" | "CSV" | "SHOPIFY" | "ETAPS";
  isSynthetic: boolean;
};

export type IncomingSale = {
  invoiceNo: string;
  phoneE164: string;
  orderDate: Date;
  total: number;
  isReplacement: boolean;
  existingOrderId: string | null; // set when an etaps order with this invoice is already stored
};

export type LegacyKind = "IMPORTED" | "CALL_CREATED";

export type AdoptionPlan = {
  adopt: { legacyOrderId: string; invoiceNo: string }[];
  supersede: { legacyOrderId: string; invoiceNo: string; byOrderId: string | null; kind: LegacyKind }[];
  ambiguous: { legacyOrderId: string; invoices: string[] }[];
  unmatched: { legacyOrderId: string; kind: LegacyKind; nearMisses: string[] }[];
};

const cents = (n: number) => Math.round(n * 100);

export function legacyKind(order: Pick<LegacyOrder, "source" | "isSynthetic">): LegacyKind {
  return order.source === "SEED" || order.isSynthetic ? "CALL_CREATED" : "IMPORTED";
}

export function adoptLegacyOrders(legacy: readonly LegacyOrder[], incoming: readonly IncomingSale[]): AdoptionPlan {
  const plan: AdoptionPlan = { adopt: [], supersede: [], ambiguous: [], unmatched: [] };
  const sales = incoming.filter((s) => !s.isReplacement);
  const day = (d: Date) => karachiDateKey(d);

  const exact = (l: LegacyOrder, s: IncomingSale) =>
    l.customerPhoneE164 !== null && l.customerPhoneE164 === s.phoneE164 && day(l.orderDate) === day(s.orderDate) && cents(l.total) === cents(s.total);

  const near = (l: LegacyOrder, s: IncomingSale) => {
    if (l.customerPhoneE164 === null || l.customerPhoneE164 !== s.phoneE164) return false;
    const ld = day(l.orderDate);
    const sd = day(s.orderDate);
    if (ld === sd) return cents(l.total) !== cents(s.total); // same day, other total
    const sameTotal = cents(l.total) === cents(s.total);
    return sameTotal && (addCalendarDays(ld, 1) === sd || addCalendarDays(ld, -1) === sd); // same total, a day apart
  };

  const candidatesOf = (l: LegacyOrder) => sales.filter((s) => exact(l, s));
  const legacyFor = new Map<string, number>(); // invoice -> how many legacy orders match it
  for (const l of legacy) for (const s of candidatesOf(l)) legacyFor.set(s.invoiceNo, (legacyFor.get(s.invoiceNo) ?? 0) + 1);

  for (const l of legacy) {
    const kind = legacyKind(l);
    const candidates = candidatesOf(l);
    if (candidates.length === 0) {
      plan.unmatched.push({ legacyOrderId: l.id, kind, nearMisses: sales.filter((s) => near(l, s)).map((s) => s.invoiceNo) });
      continue;
    }
    if (candidates.length > 1 || (legacyFor.get(candidates[0].invoiceNo) ?? 0) > 1) {
      plan.ambiguous.push({ legacyOrderId: l.id, invoices: candidates.map((s) => s.invoiceNo) });
      continue;
    }
    const sale = candidates[0];
    if (kind === "IMPORTED" && sale.existingOrderId === null) {
      plan.adopt.push({ legacyOrderId: l.id, invoiceNo: sale.invoiceNo });
    } else {
      plan.supersede.push({ legacyOrderId: l.id, invoiceNo: sale.invoiceNo, byOrderId: sale.existingOrderId, kind });
    }
  }
  return plan;
}
