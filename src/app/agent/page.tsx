import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { LeadCard } from "@/components/lead-card";
import { computeRecommendation, type PurchaseHistory } from "@/lib/recommendations";
import { ThemedSelect } from "@/components/themed-select";

function today(): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
}

const customerSelect = {
  id: true,
  name: true,
  phone: true,
  segment: true,
  priorityScore: true,
  currentStatus: { select: { label: true } },
  lastOrderDate: true,
  totalOrders: true,
  lifetimeValue: true,
  averageOrderValue: true,
  lastCallOutcome: true,
  nextContactDate: true,
  orders: { select: { items: { select: { quantity: true, product: { select: { name: true } } } } } },
} as const;

function purchaseHistory(orders: { items: { quantity: number; product: { name: string } }[] }[]): PurchaseHistory {
  const history: PurchaseHistory = new Map();
  for (const order of orders) {
    for (const item of order.items) {
      history.set(item.product.name, (history.get(item.product.name) ?? 0) + item.quantity);
    }
  }
  return history;
}

export default async function AgentQueuePage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>;
}) {
  const { status } = await searchParams;
  const session = await auth();
  const agentId = session!.user.id;
  const assignDate = today();

  const statusFilter = status ? { customer: { currentStatusKey: status } } : {};

  const [statusRules, carryForwardCount, todayQueueCount, completedToday, carryForward, todayQueue] =
    await Promise.all([
      prisma.statusRule.findMany({ orderBy: { sortOrder: "asc" } }),
      prisma.dailyAssignment.count({ where: { agentId, status: "PENDING", assignDate: { lt: assignDate } } }),
      prisma.dailyAssignment.count({ where: { agentId, status: "PENDING", assignDate } }),
      prisma.dailyAssignment.count({ where: { agentId, status: "COMPLETED", assignDate } }),
      prisma.dailyAssignment.findMany({
        where: { agentId, status: "PENDING", assignDate: { lt: assignDate }, ...statusFilter },
        include: { customer: { select: customerSelect } },
        orderBy: { customer: { priorityScore: "desc" } },
      }),
      prisma.dailyAssignment.findMany({
        where: { agentId, status: "PENDING", assignDate, ...statusFilter },
        include: { customer: { select: customerSelect } },
        orderBy: { customer: { priorityScore: "desc" } },
      }),
    ]);

  const assignedToday = todayQueueCount + completedToday;
  const totalWorkload = carryForwardCount + assignedToday;
  const completionRate = assignedToday > 0 ? Math.round((completedToday / assignedToday) * 100) : 0;

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900 dark:text-slate-100">My Calling Queue</h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
          {assignedToday} assigned today · {carryForwardCount} carried forward · {totalWorkload} total workload
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
        <StatCard label="Assigned today" value={assignedToday} />
        <StatCard label="Completed" value={completedToday} />
        <StatCard label="Remaining today" value={todayQueueCount} />
        <StatCard label="Completion rate" value={`${completionRate}%`} />
      </div>

      <form className="flex flex-wrap items-center gap-2" action="/agent">
        <ThemedSelect
          name="status"
          defaultValue={status ?? ""}
          placeholder="All statuses"
          options={statusRules.map((rule) => ({ value: rule.key, label: rule.label }))}
          className="w-48"
        />
        <button type="submit" className="rounded-md border border-slate-300 dark:border-slate-600 px-3 py-2 text-sm hover:bg-slate-50 dark:hover:bg-slate-700">
          Filter
        </button>
        {status && (
          <a href="/agent" className="text-sm text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100">
            Clear
          </a>
        )}
      </form>

      {carryForward.length > 0 && (
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Carried forward ({carryForward.length})</h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">Leads left over from a previous day — work these first.</p>
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {carryForward.map((a) => (
              <LeadCard
                key={a.id}
                customer={a.customer}
                leadCategory={a.leadCategory}
                carriedForward
                basePath="/agent/customers"
                recommendation={computeRecommendation(purchaseHistory(a.customer.orders))}
              />
            ))}
          </div>
        </div>
      )}

      <div>
        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Today&apos;s queue ({todayQueue.length} shown)</h2>
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {todayQueue.map((a) => (
            <LeadCard
              key={a.id}
              customer={a.customer}
              leadCategory={a.leadCategory}
              basePath="/agent/customers"
              recommendation={computeRecommendation(purchaseHistory(a.customer.orders))}
            />
          ))}
          {todayQueue.length === 0 && carryForward.length === 0 && status && (
            <p className="text-sm text-slate-600 dark:text-slate-300">No leads with this status in your queue.</p>
          )}
          {todayQueue.length === 0 && carryForward.length === 0 && !status && (
            <p className="text-sm text-slate-600 dark:text-slate-300">No leads assigned yet. Check back after the admin runs today&apos;s assignment.</p>
          )}
          {todayQueue.length === 0 && carryForward.length > 0 && (
            <p className="text-sm text-slate-600 dark:text-slate-300">Today&apos;s new queue is clear — nice work.</p>
          )}
        </div>
      </div>
    </div>
  );
}

function StatCard({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-4 shadow-sm">
      <p className="text-xs text-slate-600 dark:text-slate-300">{label}</p>
      <p className="mt-1 text-2xl font-semibold text-slate-900 dark:text-slate-100">{value}</p>
    </div>
  );
}
