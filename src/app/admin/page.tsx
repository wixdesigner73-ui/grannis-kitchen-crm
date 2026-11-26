import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { getDailyKpis, getCustomerHealth } from "@/lib/dashboard-metrics";
import { requirePermission } from "@/lib/dal";
import { can } from "@/lib/permissions";
import { resolveDateRange, type DateRangeKey } from "@/lib/date-range";
import { formatKarachi, isValidDateKey, todayDateKey } from "@/lib/time";
import { DashboardPeriodForm, PERIOD_KEYS, PERIOD_OPTIONS } from "@/components/dashboard-period-form";
import { claimedSaleLines, claimedSalesPage, SALES_PAGE_SIZE } from "@/lib/team/sales-db";
import { usedOfAssignedByAgent } from "@/lib/team/agent-day-db";
import { formatUsed } from "@/lib/team/agent-day";
import { formatItems, revenueByAgent, totalClaimed } from "@/lib/team/revenue";
import { AssignmentBanner } from "@/components/assignment-banner";
import { KpiIcon, type KpiIconName, type KpiTone } from "@/components/kpi-icon";
import { getLook } from "@/lib/brand/look";
import { bannerFor } from "@/lib/assign/db";
import { CorrectDispositionForm } from "@/components/correct-disposition-form";
import { correctionStatuses, latestCallIdOf } from "@/lib/correction/db";

function formatMoney(value: number) {
  return `Rs. ${value.toLocaleString("en-PK", { maximumFractionDigits: 0 })}`;
}

type SearchParams = { range?: string; from?: string; to?: string; page?: string; notice?: string };

// The home of the admin area, for the Owner and the Manager: revenue for any period, agent by agent, the converted orders,
// today's call numbers and a way into the callbacks and the blacklisted numbers. Revenue here is CLAIMED sales: what
// agents recorded in the CRM with "Ordered", not yet confirmed by etaps or delivery.
export default async function AdminHomePage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const session = await requirePermission("dashboard.view");
  const isOwner = can(session.user.effectiveRole, "legacyAdmin.area");
  const query = await searchParams;
  const range: DateRangeKey = (PERIOD_KEYS as readonly string[]).includes(query.range ?? "") ? (query.range as DateRangeKey) : "today";
  const from = query.from && isValidDateKey(query.from) ? query.from : undefined;
  const to = query.to && isValidDateKey(query.to) ? query.to : undefined;
  const page = Math.max(1, Math.min(Number.parseInt(query.page ?? "1", 10) || 1, 10_000));
  const period = resolveDateRange(range, from, to);
  const periodLabel = range === "custom" ? `${from ?? todayDateKey()} to ${to ?? "today"}` : (PERIOD_OPTIONS.find((o) => o.value === range)?.label ?? "Today");

  // Sequential, not Promise.all: the local dev Postgres enforces a hard connection_limit=10 server-side.
  const kpis = await getDailyKpis();
  const health = await getCustomerHealth();
  const lines = await claimedSaleLines(prisma, period);
  const sales = await claimedSalesPage(prisma, period, page);
  const canCorrect = can(session.user.effectiveRole, "calls.correct");
  const statusRules = canCorrect ? await correctionStatuses(prisma) : [];
  const latestIds = canCorrect ? await latestCallIdOf(prisma, sales.rows.map((s) => s.customerId)) : new Set<string>();

  const newLook = (await getLook()).on; // T-BRAND: icons on the cards; with the switch OFF the cards are drawn as before
  const assignmentBanner = can(session.user.effectiveRole, "assignments.view") ? await bannerFor(prisma, new Date()) : null;
  const total = totalClaimed(lines);
  const byAgent = revenueByAgent(lines);
  const agents = await prisma.user.findMany({
    where: { role: "AGENT", OR: [{ agentStatus: "ACTIVE" }, { id: { in: byAgent.map((r) => r.agentId) } }] },
    select: { id: true, name: true, agentStatus: true },
    orderBy: { name: "asc" },
  });
  const used = await usedOfAssignedByAgent(prisma, agents.map((a) => a.id), todayDateKey());
  const revenueOf = new Map(byAgent.map((r) => [r.agentId, r]));
  const agentRows = agents
    .map((a) => ({ ...a, orders: revenueOf.get(a.id)?.orders ?? 0, revenue: revenueOf.get(a.id)?.revenue ?? 0, used: used.get(a.id) }))
    .sort((a, b) => b.revenue - a.revenue || a.name.localeCompare(b.name));

  // Cards with an href drill into another screen. The Call Activity browser is Owner-only for now.
  const kpiCards: { label: string; value: string; href?: string; highlight?: boolean; icon: KpiIconName; tone: KpiTone }[] = [
    { label: "Assigned today", value: String(kpis.assigned), icon: "assigned", tone: "blue" },
    { label: "Attempted today", value: String(kpis.attempted), href: isOwner ? "/admin/reports/calls?range=today" : undefined, icon: "phone", tone: "plum" },
    { label: "Connected today", value: String(kpis.connected), icon: "connected", tone: "green" },
    { label: "No Answer today", value: String(kpis.noAnswer), href: isOwner ? "/admin/reports/calls?range=today&outcome=NO_ANSWER" : undefined, highlight: true, icon: "noanswer", tone: "slate" },
    { label: "Orders today", value: String(kpis.orders), href: isOwner ? "/admin/reports/calls?range=today&outcome=ORDERED" : undefined, icon: "orders", tone: "gold" },
    { label: "Conversion rate", value: `${kpis.conversionRate}%`, icon: "percent", tone: "green" },
    { label: "Callbacks due today", value: String(kpis.callbacksDue), href: "/admin/callbacks", icon: "bell", tone: "blue" },
    { label: "Overdue callbacks", value: String(kpis.callbacksOverdue), href: "/admin/callbacks", icon: "alert", tone: "red" },
  ];

  const card = "rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-5 shadow-sm";
  const th = "px-4 py-2 font-medium";
  const totalPages = Math.max(1, Math.ceil(sales.total / SALES_PAGE_SIZE));
  const pageLink = (p: number) => {
    const params = new URLSearchParams({ range });
    if (range === "custom") {
      if (from) params.set("from", from);
      if (to) params.set("to", to);
    }
    params.set("page", String(p));
    return `/admin?${params.toString()}`;
  };

  return (
    <div className="space-y-8">
      {assignmentBanner && <AssignmentBanner banner={assignmentBanner} />}
      <div>
        <h1 className="text-2xl font-semibold text-slate-900 dark:text-slate-100">Dashboard</h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">Revenue, agents and today&apos;s calling at a glance.</p>
      </div>

      <section className="space-y-4" aria-label="Revenue">
        <DashboardPeriodForm range={range} from={from} to={to} action="/admin" />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          {[
            { label: `Claimed revenue · ${periodLabel}`, value: formatMoney(total.revenue), icon: "money" as KpiIconName, tone: "gold" as KpiTone },
            { label: "Orders recorded", value: String(total.orders), icon: "orders" as KpiIconName, tone: "green" as KpiTone },
            { label: "Average order value", value: formatMoney(total.orders > 0 ? total.revenue / total.orders : 0), icon: "avg" as KpiIconName, tone: "blue" as KpiTone },
          ].map((c) => (
            <div key={c.label} className={card}>
              {newLook ? (
                <div className="gk-kpi">
                  <KpiIcon name={c.icon} tone={c.tone} />
                  <div>
                    <p className="text-sm text-slate-600 dark:text-slate-300">{c.label}</p>
                    <p className="mt-1 text-2xl font-semibold text-slate-900 dark:text-slate-100">{c.value}</p>
                  </div>
                </div>
              ) : (
                <>
                  <p className="text-sm text-slate-600 dark:text-slate-300">{c.label}</p>
                  <p className="mt-2 text-2xl font-semibold text-slate-900 dark:text-slate-100">{c.value}</p>
                </>
              )}
            </div>
          ))}
        </div>
        <p className="text-xs text-slate-600 dark:text-slate-300">
          Claimed: sales the agents recorded in the CRM with &ldquo;Ordered&rdquo;, counted on the day they were recorded (Karachi time). They are not yet confirmed by etaps or delivery.
        </p>
      </section>

      <section aria-label="Agents">
        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Agent-wise revenue · {periodLabel}</h2>
        <div className="mt-3 overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 shadow-sm">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300">
              <tr>
                <th className={th}>Agent</th>
                <th className={th}>Orders</th>
                <th className={th}>Claimed revenue</th>
                <th className={th}>Numbers used today (used / assigned)</th>
              </tr>
            </thead>
            <tbody>
              {agentRows.map((a) => (
                <tr key={a.id} className="border-b border-slate-100 dark:border-slate-800 last:border-0">
                  <td className="px-4 py-2 text-slate-900 dark:text-slate-100">
                    {a.name}
                    {a.agentStatus !== "ACTIVE" && <span className="ml-2 text-xs text-slate-500">(inactive)</span>}
                  </td>
                  <td className="px-4 py-2 text-slate-600 dark:text-slate-300">{a.orders}</td>
                  <td className="px-4 py-2 text-slate-900 dark:text-slate-100">{formatMoney(a.revenue)}</td>
                  <td className="px-4 py-2 text-slate-600 dark:text-slate-300">{a.used ? formatUsed(a.used) : "0 / 0"}</td>
                </tr>
              ))}
              {agentRows.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-4 py-6 text-center text-slate-600 dark:text-slate-300">
                    No agents yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {query.notice === "corrected" && <p role="status" className="rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950 p-3 text-sm text-emerald-800 dark:text-emerald-200">The disposition was corrected. A voided order no longer counts in revenue.</p>}

      <section aria-label="Converted orders">
        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Converted orders · {periodLabel} ({sales.total})</h2>
        <div className="mt-3 overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 shadow-sm">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300">
              <tr>
                <th className={th}>Time</th>
                <th className={th}>Agent</th>
                <th className={th}>Customer</th>
                <th className={th}>Products</th>
                <th className={th}>Amount</th>
                {canCorrect && <th className={th}>Correction</th>}
              </tr>
            </thead>
            <tbody>
              {sales.rows.map((s) => (
                <tr key={s.id} className="border-b border-slate-100 dark:border-slate-800 last:border-0 align-top">
                  <td className="px-4 py-2 whitespace-nowrap text-slate-600 dark:text-slate-300">{formatKarachi(s.at)}</td>
                  <td className="px-4 py-2 text-slate-900 dark:text-slate-100">
                    {s.agentName}
                    {s.recordedByName && <span className="block text-xs text-slate-500 dark:text-slate-400">recorded by {s.recordedByName}</span>}
                  </td>
                  <td className="px-4 py-2 text-slate-900 dark:text-slate-100">
                    {isOwner ? (
                      <Link href={`/admin/customers/${s.customerId}`} className="hover:underline">
                        {s.customerName}
                      </Link>
                    ) : (
                      s.customerName
                    )}
                    <span className="block text-xs text-slate-500 dark:text-slate-400">{s.customerPhone}</span>
                  </td>
                  <td className="px-4 py-2 text-slate-600 dark:text-slate-300">{formatItems(s.items)}</td>
                  <td className="px-4 py-2 whitespace-nowrap text-slate-900 dark:text-slate-100">{formatMoney(s.amount)}</td>
                  {canCorrect && (
                    <td className="px-4 py-2">
                      <CorrectDispositionForm callLogId={s.id} currentKey="ORDERED" currentLabel="Ordered" statuses={statusRules} orderAmountLabel={formatMoney(s.amount)} returnTo={pageLink(page)} isLatestCall={latestIds.has(s.id)} />
                    </td>
                  )}
                </tr>
              ))}
              {sales.rows.length === 0 && (
                <tr>
                  <td colSpan={canCorrect ? 6 : 5} className="px-4 py-6 text-center text-slate-600 dark:text-slate-300">
                    No sales recorded in this period.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {totalPages > 1 && (
          <div className="mt-3 flex items-center gap-3 text-sm text-slate-600 dark:text-slate-300">
            {page > 1 && <Link href={pageLink(page - 1)}>← Newer</Link>}
            <span>
              Page {page} of {totalPages}
            </span>
            {page < totalPages && <Link href={pageLink(page + 1)}>Older →</Link>}
          </div>
        )}
      </section>

      <section aria-label="Today">
        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Today&apos;s calling</h2>
        <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-3 lg:grid-cols-4">
          {kpiCards.map((c) => {
            const text = (
              <>
                <p className="text-sm text-slate-600 dark:text-slate-300">{c.label}</p>
                <p className="mt-2 text-2xl font-semibold text-slate-900 dark:text-slate-100">{c.value}</p>
              </>
            );
            const body = newLook ? (
              <div className="gk-kpi">
                <KpiIcon name={c.icon} tone={c.tone} />
                <div>{text}</div>
              </div>
            ) : (
              text
            );
            const className = `rounded-xl border p-5 shadow-sm ${
              c.highlight ? "border-amber-300 bg-amber-50 dark:border-amber-700 dark:bg-amber-950" : "border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
            } ${c.href ? "transition hover:shadow-md hover:border-slate-300 dark:hover:border-slate-500" : ""}`;
            return c.href ? (
              <Link key={c.label} href={c.href} className={className}>
                {body}
              </Link>
            ) : (
              <div key={c.label} className={className}>
                {body}
              </div>
            );
          })}
        </div>
      </section>

      <section aria-label="Customer health">
        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Customer health</h2>
        <div className="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-4">
          {health.segments.map((s) => (
            <div key={s.segment} className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-4 shadow-sm">
              <p className="text-xs text-slate-600 dark:text-slate-300">{s.segment}</p>
              <p className="mt-1 text-xl font-semibold text-slate-900 dark:text-slate-100">{s.count}</p>
            </div>
          ))}
          <Link href="/admin/blacklist" className="rounded-xl border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950 p-4 shadow-sm transition hover:shadow-md">
            <p className="text-xs text-red-600 dark:text-red-400">Blacklisted (see the list)</p>
            <p className="mt-1 text-xl font-semibold text-red-700 dark:text-red-300">{health.blacklisted}</p>
          </Link>
        </div>
      </section>
    </div>
  );
}
