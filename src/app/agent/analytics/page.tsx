import { requireSession } from "@/lib/dal";
import { prisma } from "@/lib/prisma";

function formatMoney(value: number) {
  return `Rs. ${value.toLocaleString("en-PK", { maximumFractionDigits: 0 })}`;
}

export default async function MyAnalyticsPage() {
  const session = await requireSession();
  const agentId = session.user.id;

  const [attempted, connected, ordersWithLogs] = await Promise.all([
    prisma.callLog.count({ where: { agentId } }),
    prisma.callLog.count({ where: { agentId, outcomeKey: { not: "NO_ANSWER" } } }),
    prisma.callLog.findMany({
      where: { agentId, resultingOrderId: { not: null } },
      select: { resultingOrder: { select: { totalAmount: true } } },
    }),
  ]);

  const orders = ordersWithLogs.length;
  const revenue = ordersWithLogs.reduce((sum, c) => sum + Number(c.resultingOrder?.totalAmount ?? 0), 0);
  const conversionRate = attempted > 0 ? Math.round((orders / attempted) * 1000) / 10 : 0;
  const averageOrderValue = orders > 0 ? revenue / orders : 0;
  const averageCallsPerOrder = orders > 0 ? Math.round((attempted / orders) * 10) / 10 : null;

  const cards: { label: string; value: string }[] = [
    { label: "Calls attempted", value: String(attempted) },
    { label: "Connected calls", value: String(connected) },
    { label: "Orders", value: String(orders) },
    { label: "Conversion rate", value: `${conversionRate}%` },
    { label: "Revenue generated", value: formatMoney(revenue) },
    { label: "Average order value", value: formatMoney(averageOrderValue) },
    { label: "Average calls per order", value: averageCallsPerOrder !== null ? String(averageCallsPerOrder) : "—" },
  ];

  return (
    <div>
      <h1 className="text-2xl font-semibold text-slate-900 dark:text-slate-100">My Analytics</h1>
      <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">Your own productivity, calling and sales metrics (all time).</p>

      <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {cards.map((card) => (
          <div key={card.label} className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-5 shadow-sm">
            <p className="text-sm text-slate-600 dark:text-slate-300">{card.label}</p>
            <p className="mt-2 text-2xl font-semibold text-slate-900 dark:text-slate-100">{card.value}</p>
          </div>
        ))}
      </div>
    </div>
  );
}
