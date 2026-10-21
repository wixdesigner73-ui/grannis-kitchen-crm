// What an upload would do to the orders already stored, matched by invoice number (docs/PLAN.md 5.5).
// Returns a plan (create / update / unchanged / conflicts); T8 applies it in one transaction.
// The order of arrival never matters: a status only moves forward, or when the file's own
// "Status Updated At" is newer. So an old daily file cannot undo Delivered, and a weekly file can still
// move Delivered to Returned when the return happened later. Pure.

import type { ReportKind } from "@/lib/etaps/mapping";
import type { OrderRecord } from "@/lib/etaps/build-order";
import type { OrderState } from "@/lib/ledger/order-state";

export type ExistingOrder = {
  id: string;
  invoiceNo: string;
  customerPhoneE164: string | null;
  total: number;
  orderDate: Date;
  channel: string;
  createdByUsername: string | null;
  orderSourceRaw: string | null;
  statusRaw: string | null;
  state: OrderState;
  statusUpdatedAt: Date | null;
  lastUploadKind: ReportKind | null; // the kind of the file that last touched this order
  shippedAt: Date | null;
  deliveredAt: Date | null;
  cancelReason: string | null;
  deliveryCharges: number | null;
  paymentMethod: string | null;
  courier: string | null;
  productsText: string | null;
  itemsComplete: boolean;
  isReplacement: boolean;
};

type Change = { from: unknown; to: unknown };

export type OrderUpdate = {
  orderId: string;
  invoiceNo: string;
  rowNumber: number;
  changes: Record<string, Change>; // field -> old and new value
  statusApplied: boolean;
  totalChange: { from: number; to: number } | null;
};

export type UpsertConflict = { invoiceNo: string; rowNumber: number; code: "PHONE_MISMATCH"; message: string };

export type UpsertPlan = {
  create: OrderRecord[];
  update: OrderUpdate[];
  unchanged: string[]; // invoice numbers
  conflicts: UpsertConflict[];
  staleStatus: string[]; // invoices whose incoming status was older than what is stored and was ignored
};

// How far an order has got. UNMAPPED has no rank: an unknown word never counts as progress.
function rank(state: OrderState): number {
  switch (state) {
    case "OPEN":
      return 0;
    case "SHIPPED":
      return 1;
    case "DELIVERED":
    case "RETURNED":
    case "CANCELLED":
      return 2;
    default:
      return -1;
  }
}

const time = (d: Date | null) => (d ? d.getTime() : null);

export function shouldApplyStatus(existing: ExistingOrder, incoming: OrderRecord, kind: ReportKind): boolean {
  if (existing.state === incoming.state && existing.statusRaw === incoming.statusRaw) return false;
  if (existing.state === "UNMAPPED") return true;

  const incomingAt = time(incoming.statusUpdatedAt);
  const existingAt = time(existing.statusUpdatedAt);
  if (incomingAt !== null && existingAt !== null) {
    if (incomingAt > existingAt) return true;
    if (incomingAt < existingAt) return false;
    return kind === "WEEKLY" && existing.lastUploadKind !== "WEEKLY"; // tie: the weekly report wins
  }
  if (incomingAt !== null) return true; // the stored status has no time, so a dated one is better evidence
  return rank(incoming.state) > rank(existing.state); // no time in the file (daily): forward only
}

const SIMPLE_FIELDS = [
  "orderDate",
  "total",
  "channel",
  "createdByUsername",
  "orderSourceRaw",
  "shippedAt",
  "deliveredAt",
  "cancelReason",
  "deliveryCharges",
  "paymentMethod",
  "courier",
  "productsText",
  "itemsComplete",
  "isReplacement",
] as const;

const same = (a: unknown, b: unknown) => (a instanceof Date && b instanceof Date ? a.getTime() === b.getTime() : a === b);

export function planUpsert(existing: readonly ExistingOrder[], incoming: readonly OrderRecord[], context: { kind: ReportKind }): UpsertPlan {
  const byInvoice = new Map(existing.map((o) => [o.invoiceNo, o]));
  const plan: UpsertPlan = { create: [], update: [], unchanged: [], conflicts: [], staleStatus: [] };

  for (const record of incoming) {
    const stored = byInvoice.get(record.invoiceNo);
    if (!stored) {
      plan.create.push(record);
      continue;
    }
    if (stored.customerPhoneE164 !== null && stored.customerPhoneE164 !== record.phoneE164) {
      plan.conflicts.push({
        invoiceNo: record.invoiceNo,
        rowNumber: record.rowNumber,
        code: "PHONE_MISMATCH",
        message: `Invoice ${record.invoiceNo} is already stored for a different phone number; the row was not applied.`,
      });
      continue;
    }

    const changes: Record<string, Change> = {};
    for (const field of SIMPLE_FIELDS) {
      const to = record[field];
      if (to === null || to === undefined) continue; // a blank never overwrites a stored value
      const from = stored[field];
      if (!same(from, to)) changes[field] = { from, to };
    }

    const statusApplied = shouldApplyStatus(stored, record, context.kind);
    if (statusApplied) {
      changes.state = { from: stored.state, to: record.state };
      changes.statusRaw = { from: stored.statusRaw, to: record.statusRaw };
      if (record.statusUpdatedAt && !same(stored.statusUpdatedAt, record.statusUpdatedAt)) {
        changes.statusUpdatedAt = { from: stored.statusUpdatedAt, to: record.statusUpdatedAt };
      }
    } else if (stored.state !== record.state) {
      plan.staleStatus.push(record.invoiceNo);
    }

    if (Object.keys(changes).length === 0) {
      plan.unchanged.push(record.invoiceNo);
      continue;
    }
    plan.update.push({
      orderId: stored.id,
      invoiceNo: record.invoiceNo,
      rowNumber: record.rowNumber,
      changes,
      statusApplied,
      totalChange: changes.total ? { from: changes.total.from as number, to: changes.total.to as number } : null,
    });
  }
  return plan;
}
