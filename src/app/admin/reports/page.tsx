import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { addCalendarDays, startOfKarachiDay, todayDateKey } from "@/lib/time";
import { requirePermission } from "@/lib/dal";

function formatMoney(value: number) {
  return `Rs. ${value.toLocaleString("en-PK", { maximumFractionDigits: 0 })}`;
}

type RevenueRow = { label: string; orders: number; revenue: number; agentId?: string };
type ProductRow = { product: string; quantity: number; revenue: number };
type DayRow = { day: string; revenue: number };

export default async function ReportsPage() {
  await requirePermission("legacyAdmin.area"); // Owner only until T4b
  // Raw SQL, not fetch-everything-into-Node: this report aggregates across
  // the full order/call-log history (tens of thousands of rows once real
  // data is imported), and Prisma's groupBy can't aggregate a field from a
  // *joined* table (e.g. Order.totalAmount while grouping by CallLog.agentId),
  // so a JOIN + GROUP BY done in Postgres is both the only correct option
  // and far faster than pulling every row into memory.
  const [byAgent, bySegment, topProducts, last14Days] = await Promise.all([
    prisma.$queryRaw<RevenueRow[]>`
      SELECT u.name AS label, u.id AS "agentId", COUNT(*)::int AS orders, COALESCE(SUM(o."totalAmount"), 0)::float AS revenue
      FROM "CallLog" cl
      JOIN "Order" o ON o.id = cl."resultingOrderId" AND o."voidedAt" IS NULL
      JOIN "User" u ON u.id = cl."agentId"
      GROUP BY u.name, u.id
      ORDER BY revenue DESC
    `,
    prisma.$queryRaw<RevenueRow[]>`
      SELECT COALESCE(c.segment, 'Unscored') AS label, COUNT(*)::int AS orders, COALESCE(SUM(o."totalAmount"), 0)::float AS revenue
      FROM "Order" o
      JOIN "Customer" c ON c.id = o."customerId"
      WHERE o."voidedAt" IS NULL
      GROUP BY COALESCE(c.segment, 'Unscored')
      ORDER BY revenue DESC
    `,
    prisma.$queryRaw<ProductRow[]>`
      SELECT p.name AS product, SUM(oi.quantity)::int AS quantity, SUM(oi.quantity * oi."unitPrice")::float AS revenue
      FROM "OrderItem" oi
      JOIN "Product" p ON p.id = oi."productId"
      JOIN "Order" o ON o.id = oi."orderId" AND o."voidedAt" IS NULL
      GROUP BY p.name
      ORDER BY revenue DESC
      LIMIT 10
    `,
    prisma.$queryRaw<DayRow[]>`
      SELECT to_char(date_trunc('day', (o."orderDate" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Karachi'), 'YYYY-MM-DD') AS day,
             COALESCE(SUM(o."totalAmount"), 0)::float AS revenue
      FROM "Order" o
      WHERE o."voidedAt" IS NULL AND o."orderDate" >= ${startOfKarachiDay(addCalendarDays(todayDateKey(), -13))}
      GROUP BY day
      ORDER BY day
    `,
  ]);

  // Fill in any missing days in the last-14 window with zero so the chart
  // doesn't skip days that had no orders.
  const days: string[] = [];
  const todayKey = todayDateKey(); // Karachi calendar day
  for (let i = 13; i >= 0; i--) {
    days.push(addCalendarDays(todayKey, -i));
  }
  const byDate = new Map<string, number>(days.map((d) => [d, 0]));
  for (const row of last14Days) {
    if (byDate.has(row.day)) byDate.set(row.day, row.revenue);
  }

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900 dark:text-slate-100">Revenue Attribution</h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
          Agent → Customer → Call → Product → Order → Revenue (spec §19). Agent totals only include orders
          attributed to a logged call.
        </p>
      </div>

      <ReportTable title="Revenue by agent" rows={byAgent} />
      <ReportTable title="Revenue by segment" rows={bySegment} />

      <div>
        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Top products by revenue</h2>
        <div className="mt-3 overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 shadow-sm">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300">
              <tr>
                <th className="px-4 py-2 font-medium">Product</th>
                <th className="px-4 py-2 font-medium">Units sold</th>
                <th className="px-4 py-2 font-medium">Revenue</th>
              </tr>
            </thead>
            <tbody>
              {topProducts.map((v) => (
                <tr key={v.product} className="border-b border-slate-100 dark:border-slate-800 last:border-0">
                  <td className="px-4 py-2 text-slate-900 dark:text-slate-100">{v.product}</td>
                  <td className="px-4 py-2 text-slate-600 dark:text-slate-300">{v.quantity}</td>
                  <td className="px-4 py-2 text-slate-600 dark:text-slate-300">{formatMoney(v.revenue)}</td>
                </tr>
              ))}
              {topProducts.length === 0 && (
                <tr>
                  <td colSpan={3} className="px-4 py-8 text-center text-slate-600 dark:text-slate-300">
                    No data yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div>
        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Revenue — last 14 days</h2>
        <div className="mt-3 overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-4 shadow-sm">
          <div className="flex items-end gap-2" style={{ minWidth: `${days.length * 48}px` }}>
            {days.map((d) => {
              const value = byDate.get(d) ?? 0;
              const max = Math.max(...byDate.values(), 1);
              const heightPct = Math.max(4, Math.round((value / max) * 100));
              return (
                <div key={d} className="flex flex-1 flex-col items-center gap-1">
                  <div className="flex h-32 w-full items-end">
                    <div className="w-full rounded-t bg-slate-900 dark:bg-slate-200" style={{ height: `${heightPct}%` }} title={formatMoney(value)} />
                  </div>
                  <span className="text-[10px] text-slate-600 dark:text-slate-300">{d.slice(5)}</span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

function ReportTable({ title, rows }: { title: string; rows: RevenueRow[] }) {
  return (
    <div>
      <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">{title}</h2>
      <div className="mt-3 overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 shadow-sm">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300">
            <tr>
              <th className="px-4 py-2 font-medium">Label</th>
              <th className="px-4 py-2 font-medium">Orders</th>
              <th className="px-4 py-2 font-medium">Revenue</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((v) => (
              <tr key={v.label} className="border-b border-slate-100 dark:border-slate-800 last:border-0">
                <td className="px-4 py-2 text-slate-900 dark:text-slate-100">
                  {v.agentId ? (
                    <Link href={`/admin/reports/calls?range=7d&agentId=${v.agentId}`} className="hover:underline">
                      {v.label}
                    </Link>
                  ) : (
                    v.label
                  )}
                </td>
                <td className="px-4 py-2 text-slate-600 dark:text-slate-300">{v.orders}</td>
                <td className="px-4 py-2 text-slate-600 dark:text-slate-300">{formatMoney(v.revenue)}</td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={3} className="px-4 py-8 text-center text-slate-600 dark:text-slate-300">
                  No data yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
