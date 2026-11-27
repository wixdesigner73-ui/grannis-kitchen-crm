import Link from "next/link";
import { requireSession } from "@/lib/dal";
import { prisma } from "@/lib/prisma";
import { LeadCard } from "@/components/lead-card";
import { computeRecommendation, type PurchaseHistory } from "@/lib/recommendations";
import { ThemedSelect } from "@/components/themed-select";
import { formatKarachi, karachiDayRange, todayDateKey, todayDbDate } from "@/lib/time";
import { isSwitchOn } from "@/lib/settings/store";
import { planCarry } from "@/lib/team/carry-db";
import { usedOfAssignedByAgent } from "@/lib/team/agent-day-db";
import { formatUsed } from "@/lib/team/agent-day";
import { CallWorkspace } from "@/components/call-workspace";
import { buildQueue } from "@/lib/workspace/db";
import { KpiIcon, type KpiIconName, type KpiTone } from "@/components/kpi-icon";
import { getLook } from "@/lib/brand/look";
import { explainEmptyQueue } from "@/lib/assign/labels";
import { agentDayForDisplay } from "@/lib/assign/calendar-db";
import { ranToday } from "@/lib/assign/db";
import { getSetting } from "@/lib/settings/store";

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
  averageReorderDays: true,
  lastCallOutcome: true,
  nextContactDate: true,
  orders: { where: { voidedAt: null }, select: { items: { select: { quantity: true, product: { select: { name: true } } } } } },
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
  const session = await requireSession();
  const agentId = session.user.id;
  const now = new Date();
  const assignDate = todayDbDate(); // the Karachi calendar day, not the server's
  const dayKey = todayDateKey(now);
  const { start: dayStart, end: dayEnd } = karachiDayRange(dayKey);

  const statusFilter = status ? { customer: { currentStatusKey: status } } : {};

  const [statusRules, todayQueueCount, completedList, carryForwardAll, todayQueue, carryOn, workspaceOn, rulesOn] = await Promise.all([
    prisma.statusRule.findMany({ orderBy: { sortOrder: "asc" } }),
    prisma.dailyAssignment.count({ where: { agentId, status: "PENDING", assignDate } }),
    // the numbers worked today move here, out of the queue
    prisma.dailyAssignment.findMany({
      where: { agentId, status: "COMPLETED", completedAt: { gte: dayStart, lt: dayEnd } },
      orderBy: { completedAt: "desc" },
      select: { id: true, completedAt: true, customer: { select: { id: true, name: true, phone: true, lastCallOutcome: true, currentStatus: { select: { label: true } } } } },
    }),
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
    isSwitchOn("CARRY_FORWARD_MODE", prisma),
    isSwitchOn("WORKSPACE_MODE", prisma),
    isSwitchOn("RULES_MODE", prisma),
  ]);

  // Carried-forward numbers: with the carry switch ON, a number that is no longer allowed (ordered since, blacklisted, paused,
  // a callback set for later) or has been carried too long is not shown; the next daily run sends it back to the pool.
  let carryForward = carryForwardAll;
  let hidden = 0;
  let carryForwardCount = await prisma.dailyAssignment.count({ where: { agentId, status: "PENDING", assignDate: { lt: assignDate } } });
  if (carryOn) {
    const verdicts = await planCarry(prisma, now, { agentId });
    const keep = new Set(verdicts.filter((v) => v.decision.keep).map((v) => v.id));
    hidden = verdicts.length - keep.size;
    carryForward = carryForwardAll.filter((a) => keep.has(a.id));
    carryForwardCount = keep.size;
  }

  // "Used of assigned": the numbers I had today (new and carried, still open or closed today) that I called today.
  const day = (await usedOfAssignedByAgent(prisma, [agentId], dayKey)).get(agentId) ?? { assigned: 0, used: 0 };
  const assigned = Math.max(0, day.assigned - hidden);
  const used = Math.min(day.used, assigned);
  const remaining = todayQueueCount + carryForwardCount;
  const newLook = (await getLook()).on; // T-BRAND
  // Nothing to call: say why (the daily run was not pressed, the agent was not active or on duty when it ran, or older numbers went back to the pool).
  const me = await prisma.user.findUnique({ where: { id: agentId }, select: { agentStatus: true, onDuty: true } });
  const emptyReason =
    !status && todayQueueCount === 0 && carryForward.length === 0
      ? explainEmptyQueue({
          newToday: todayQueueCount, carried: carryForward.length, carriedHidden: hidden, agentActive: me?.agentStatus === "ACTIVE", onDuty: me?.onDuty ?? true,
          runToday: await ranToday(prisma, dayKey), workingDay: (await agentDayForDisplay(prisma, dayKey)).working, workingDaysLimit: await getSetting("CARRY_FORWARD_MAX_WORKING_DAYS", prisma),
        })
      : null;
  const completionRate = assigned > 0 ? Math.round((used / assigned) * 100) : 0;

  // WORKSPACE_MODE ON: the list opens a call popup instead of the cards. OFF (the default): the cards below, as always.
  const workspace = workspaceOn
    ? {
        entries: await buildQueue(prisma, { agentId, now, carried: carryForward, today: todayQueue, statusKey: status || undefined }),
        products: (await prisma.product.findMany({ orderBy: { name: "asc" } })).map((p) => ({ id: p.id, name: p.name, price: Number(p.price) })),
      }
    : null;

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900 dark:text-slate-100">My Calling Queue</h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
          {formatUsed({ assigned, used })} used today · {todayQueueCount} new today · {carryForwardCount} carried forward
        </p>
      </div>

      {emptyReason && (
        <p role="status" className="rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-900/20 px-4 py-3 text-sm text-amber-900 dark:text-amber-200">{emptyReason}</p>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
        <StatCard label="Used / assigned today" value={formatUsed({ assigned, used })} icon="phone" tone="blue" newLook={newLook} />
        <StatCard label="Carried forward" value={carryForwardCount} icon="carry" tone="gold" newLook={newLook} />
        <StatCard label="Remaining" value={remaining} icon="remaining" tone="plum" newLook={newLook} />
        <StatCard label="Completion rate" value={`${completionRate}%`} icon="done" tone="green" newLook={newLook} />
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

      {workspace && (
        <CallWorkspace
          entries={workspace.entries}
          products={workspace.products}
          statuses={statusRules.map((r) =>
            rulesOn
              ? { key: r.key, label: r.label, noteRequired: r.noteRequired, reasonRequired: r.reasonRequired, callbackRequired: r.callbackRequired, stopsCustomer: r.stopReason !== null }
              : { key: r.key, label: r.label }
          )}
        />
      )}

      {!workspace && carryForward.length > 0 && (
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

      {!workspace && (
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
      )}

      <div>
        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Completed today ({completedList.length})</h2>
        {completedList.length === 0 ? (
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">Numbers you have worked today appear here.</p>
        ) : (
          <div className="mt-3 overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 shadow-sm">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300">
                <tr>
                  <th className="px-4 py-2 font-medium">Customer</th>
                  <th className="px-4 py-2 font-medium">Phone</th>
                  <th className="px-4 py-2 font-medium">Result</th>
                  <th className="px-4 py-2 font-medium">Time</th>
                </tr>
              </thead>
              <tbody>
                {completedList.map((a) => (
                  <tr key={a.id} className="border-b border-slate-100 dark:border-slate-800 last:border-0">
                    <td className="px-4 py-2">
                      <Link href={`/agent/customers/${a.customer.id}`} className="text-slate-900 dark:text-slate-100 hover:underline">
                        {a.customer.name}
                      </Link>
                    </td>
                    <td className="px-4 py-2 text-slate-600 dark:text-slate-300">{a.customer.phone}</td>
                    <td className="px-4 py-2 text-slate-600 dark:text-slate-300">{a.customer.currentStatus?.label ?? a.customer.lastCallOutcome ?? "-"}</td>
                    <td className="px-4 py-2 whitespace-nowrap text-slate-600 dark:text-slate-300">{a.completedAt ? formatKarachi(a.completedAt) : "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

function StatCard({ label, value, icon, tone, newLook }: { label: string; value: string | number; icon: KpiIconName; tone: KpiTone; newLook: boolean }) {
  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-4 shadow-sm">
      {newLook ? (
        <div className="gk-kpi">
          <KpiIcon name={icon} tone={tone} />
          <div>
            <p className="text-xs text-slate-600 dark:text-slate-300">{label}</p>
            <p className="mt-1 text-2xl font-semibold text-slate-900 dark:text-slate-100">{value}</p>
          </div>
        </div>
      ) : (
        <>
          <p className="text-xs text-slate-600 dark:text-slate-300">{label}</p>
          <p className="mt-1 text-2xl font-semibold text-slate-900 dark:text-slate-100">{value}</p>
        </>
      )}
    </div>
  );
}
