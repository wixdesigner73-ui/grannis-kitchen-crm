// Writes customers' cached totals from their orders with the ledger definition (src/lib/ledger/aggregates.ts).
// Used by the upload (many customers at once, in batches of 500 with one SQL statement each, so a big upload
// does not need thousands of round trips) and by recomputeCustomerAggregates while LEDGER_MODE is ON.
// Reads and writes through the Prisma client or a transaction passed in.

import { Prisma } from "@/generated/prisma/client";
import { toLedgerOrderInput, type OrderRowForTotals } from "@/lib/etaps/legacy-state";
import { computeCustomerAggregates, type CustomerAggregates } from "@/lib/ledger/aggregates";

type Db = Prisma.TransactionClient;

const CHUNK = 1000;
export const chunksOf = <T>(items: readonly T[], size: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
};

export async function loadOrderRowsByCustomer(db: Db, customerIds: readonly string[]): Promise<Map<string, OrderRowForTotals[]>> {
  const out = new Map<string, OrderRowForTotals[]>();
  for (const ids of chunksOf(customerIds, CHUNK)) {
    const rows = await db.order.findMany({
      where: { customerId: { in: ids }, voidedAt: null },
      select: {
        id: true, customerId: true, orderDate: true, totalAmount: true, invoiceNo: true, state: true, deliveryStatus: true,
        source: true, isSynthetic: true, isTest: true, isReplacement: true, deliveredAt: true, supersededById: true,
      },
    });
    for (const r of rows) {
      const list = out.get(r.customerId) ?? [];
      list.push({
        id: r.id, orderDate: r.orderDate, totalAmount: Number(r.totalAmount), invoiceNo: r.invoiceNo, state: r.state,
        deliveryStatus: r.deliveryStatus, source: r.source, isSynthetic: r.isSynthetic, isTest: r.isTest,
        isReplacement: r.isReplacement, deliveredAt: r.deliveredAt, supersededById: r.supersededById,
      });
      out.set(r.customerId, list);
    }
  }
  return out;
}

export function aggregatesFor(rows: readonly OrderRowForTotals[]): CustomerAggregates {
  return computeCustomerAggregates(rows.map(toLedgerOrderInput).filter((o) => o !== null));
}

const iso = (d: Date | null) => (d ? d.toISOString() : null);
const round2 = (n: number) => Math.round(n * 100) / 100;

// One UPDATE per batch of 500 customers (unnest of parallel arrays).
export async function writeTotals(db: Db, entries: readonly { id: string; totals: CustomerAggregates }[]): Promise<void> {
  for (const batch of chunksOf(entries, 500)) {
    const ids = batch.map((e) => e.id);
    const totalOrders = batch.map((e) => e.totals.totalOrders);
    const lifetime = batch.map((e) => round2(e.totals.lifetimeValue));
    const average = batch.map((e) => round2(e.totals.averageOrderValue));
    const first = batch.map((e) => iso(e.totals.firstOrderDate));
    const last = batch.map((e) => iso(e.totals.lastOrderDate));
    const days = batch.map((e) => e.totals.averageReorderDays);
    const expected = batch.map((e) => iso(e.totals.expectedReorderDate));
    const rate = batch.map((e) => e.totals.deliverySuccessRate);
    const anyDate = batch.map((e) => iso(e.totals.lastOrderAnyDate));
    const anyState = batch.map((e) => e.totals.lastOrderState);
    const open = batch.map((e) => e.totals.hasOpenOrder);
    await db.$executeRaw`
      UPDATE "Customer" AS c SET
        "totalOrders" = v.total_orders,
        "lifetimeValue" = v.lifetime_value,
        "averageOrderValue" = v.average_value,
        "firstOrderDate" = (v.first_date::timestamptz AT TIME ZONE 'UTC'),
        "lastOrderDate" = (v.last_date::timestamptz AT TIME ZONE 'UTC'),
        "averageReorderDays" = v.reorder_days,
        "expectedReorderDate" = (v.expected_date::timestamptz AT TIME ZONE 'UTC'),
        "deliverySuccessRate" = v.success_rate,
        "lastOrderAnyDate" = (v.any_date::timestamptz AT TIME ZONE 'UTC'),
        "lastOrderState" = v.any_state::"OrderState",
        "hasOpenOrder" = v.open_order,
        "updatedAt" = (now() AT TIME ZONE 'UTC')
      FROM (
        SELECT unnest(${ids}::text[]) AS id,
               unnest(${totalOrders}::int[]) AS total_orders,
               unnest(${lifetime}::numeric[]) AS lifetime_value,
               unnest(${average}::numeric[]) AS average_value,
               unnest(${first}::text[]) AS first_date,
               unnest(${last}::text[]) AS last_date,
               unnest(${days}::int[]) AS reorder_days,
               unnest(${expected}::text[]) AS expected_date,
               unnest(${rate}::numeric[]) AS success_rate,
               unnest(${anyDate}::text[]) AS any_date,
               unnest(${anyState}::text[]) AS any_state,
               unnest(${open}::boolean[]) AS open_order
      ) AS v
      WHERE c.id = v.id`;
  }
}

// Recalculates and writes the totals of the given customers; returns how many were written.
export async function recomputeLedgerTotals(db: Db, customerIds: readonly string[]): Promise<number> {
  const unique = [...new Set(customerIds)];
  const rows = await loadOrderRowsByCustomer(db, unique);
  const entries = unique.map((id) => ({ id, totals: aggregatesFor(rows.get(id) ?? []) }));
  await writeTotals(db, entries);
  return entries.length;
}
