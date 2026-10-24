// What an upload would do to customers' cached totals, worked out BEFORE anything is saved, so the
// preview can say how many customers change and show the biggest changes (Owner's condition 3).
// It uses the same definition as the real recalculation (src/lib/ledger/aggregates.ts). Pure.

import type { OrderRecord } from "@/lib/etaps/build-order";
import { toLedgerOrderInput, type OrderRowForTotals } from "@/lib/etaps/legacy-state";
import { computeCustomerAggregates, type CustomerAggregates } from "@/lib/ledger/aggregates";
import { karachiDateKey } from "@/lib/time";

export type CachedTotals = {
  totalOrders: number;
  lifetimeValue: number;
  averageReorderDays: number | null;
  expectedReorderDate: Date | null;
  deliverySuccessRate: number | null;
  hasOpenOrder: boolean;
};

export type ImpactCustomer = { id: string; name: string; phone: string; cached: CachedTotals };

export type ImpactInput = {
  customersByPhone: ReadonlyMap<string, ImpactCustomer>; // existing customers, by E.164
  ordersByCustomerId: ReadonlyMap<string, readonly OrderRowForTotals[]>; // their orders as stored now
  orderOverlays: ReadonlyMap<string, Partial<OrderRowForTotals>>; // planned changes to stored orders, by order id
  supersededOrderIds: ReadonlySet<string>; // legacy orders the upload marks as superseded
  creates: readonly OrderRecord[];
};

export type ImpactRow = {
  phone: string;
  name: string | null;
  isNewCustomer: boolean;
  before: { totalOrders: number; lifetimeValue: number } | null;
  after: { totalOrders: number; lifetimeValue: number };
  changed: string[]; // which cached fields differ
};

export type CustomerImpact = {
  customersTouched: number;
  newCustomers: number;
  changedCustomers: number; // existing customers whose cached totals will change
  unchangedCustomers: number;
  biggest: ImpactRow[]; // the largest changes first
};

const cents = (n: number) => Math.round(n * 100);
const dayOf = (d: Date | null) => (d ? karachiDateKey(d) : null);

export function changedFields(before: CachedTotals, after: CustomerAggregates): string[] {
  const out: string[] = [];
  if (before.totalOrders !== after.totalOrders) out.push("totalOrders");
  if (cents(before.lifetimeValue) !== cents(after.lifetimeValue)) out.push("lifetimeValue");
  if (before.averageReorderDays !== after.averageReorderDays) out.push("averageReorderDays");
  if (dayOf(before.expectedReorderDate) !== dayOf(after.expectedReorderDate)) out.push("expectedReorderDate");
  if ((before.deliverySuccessRate === null) !== (after.deliverySuccessRate === null) || (before.deliverySuccessRate !== null && Math.abs(before.deliverySuccessRate - (after.deliverySuccessRate ?? 0)) >= 0.005)) out.push("deliverySuccessRate");
  if (before.hasOpenOrder !== after.hasOpenOrder) out.push("hasOpenOrder");
  return out;
}

const recordAsRow = (r: OrderRecord): OrderRowForTotals => ({
  id: `new:${r.invoiceNo}`,
  orderDate: r.orderDate,
  totalAmount: r.total,
  invoiceNo: r.invoiceNo,
  state: r.state,
  deliveryStatus: null,
  source: "ETAPS",
  isSynthetic: false,
  isTest: false,
  isReplacement: r.isReplacement,
  deliveredAt: r.deliveredAt,
  supersededById: null,
});

export function projectCustomerImpact(input: ImpactInput, options: { top?: number } = {}): CustomerImpact {
  const top = options.top ?? 20;
  const createdByPhone = new Map<string, OrderRecord[]>();
  for (const record of input.creates) {
    const list = createdByPhone.get(record.phoneE164) ?? [];
    list.push(record);
    createdByPhone.set(record.phoneE164, list);
  }

  // every customer whose orders are touched: those with a new order, those with a changed stored order
  const touchedPhones = new Set<string>(createdByPhone.keys());
  const phoneByCustomerId = new Map<string, string>();
  for (const [phone, customer] of input.customersByPhone) phoneByCustomerId.set(customer.id, phone);
  for (const [customerId, rows] of input.ordersByCustomerId) {
    if (rows.some((o) => input.orderOverlays.has(o.id) || input.supersededOrderIds.has(o.id))) {
      const phone = phoneByCustomerId.get(customerId);
      if (phone) touchedPhones.add(phone);
    }
  }

  const rows: ImpactRow[] = [];
  let newCustomers = 0;
  let changed = 0;
  let unchanged = 0;

  for (const phone of [...touchedPhones].sort()) {
    const customer = input.customersByPhone.get(phone) ?? null;
    const stored = customer ? (input.ordersByCustomerId.get(customer.id) ?? []) : [];
    const afterRows = [
      ...stored.map((o) => ({ ...o, ...(input.orderOverlays.get(o.id) ?? {}), supersededById: input.supersededOrderIds.has(o.id) ? "planned" : o.supersededById })),
      ...(createdByPhone.get(phone) ?? []).map(recordAsRow),
    ];
    const after = computeCustomerAggregates(afterRows.map(toLedgerOrderInput).filter((o) => o !== null));
    const afterSummary = { totalOrders: after.totalOrders, lifetimeValue: after.lifetimeValue };

    if (!customer) {
      newCustomers++;
      rows.push({ phone, name: createdByPhone.get(phone)?.[0]?.customerName ?? null, isNewCustomer: true, before: null, after: afterSummary, changed: ["new customer"] });
      continue;
    }
    const fields = changedFields(customer.cached, after);
    if (fields.length === 0) {
      unchanged++;
      continue;
    }
    changed++;
    rows.push({
      phone,
      name: customer.name,
      isNewCustomer: false,
      before: { totalOrders: customer.cached.totalOrders, lifetimeValue: customer.cached.lifetimeValue },
      after: afterSummary,
      changed: fields,
    });
  }

  const size = (r: ImpactRow) => Math.abs(r.after.lifetimeValue - (r.before?.lifetimeValue ?? 0)) + Math.abs(r.after.totalOrders - (r.before?.totalOrders ?? 0)) * 0.001;
  const biggest = rows
    .filter((r) => !r.isNewCustomer)
    .sort((a, b) => size(b) - size(a) || a.phone.localeCompare(b.phone))
    .slice(0, top);

  return { customersTouched: touchedPhones.size, newCustomers, changedCustomers: changed, unchangedCustomers: unchanged, biggest };
}
