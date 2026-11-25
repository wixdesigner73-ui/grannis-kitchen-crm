import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/dal";
import { can } from "@/lib/permissions";
import { resolveDateRange, type DateRangeKey } from "@/lib/date-range";
import { DashboardPeriodForm, PERIOD_KEYS, PERIOD_OPTIONS } from "@/components/dashboard-period-form";
import { formatKarachi, isValidDateKey, todayDateKey } from "@/lib/time";
import { isValidId } from "@/lib/validation";
import { agentSection, agentSummary, HISTORY_PAGE_SIZE, HISTORY_SECTIONS, SECTION_LABELS, type HistorySection } from "@/lib/assign/history-db";

type Query = { range?: string; from?: string; to?: string; section?: string; page?: string };
const money = (n: number) => `Rs. ${n.toLocaleString("en-PK", { maximumFractionDigits: 0 })}`;

// One agent's full record (Owner and Manager), current or deactivated, over the same period filter as the dashboard.
export default async function AgentHistoryPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Query> }) {
  const session = await requirePermission("agents.history");
  const { id } = await params;
  if (!isValidId(id)) notFound();
  const agent = await prisma.user.findUnique({ where: { id }, select: { id: true, name: true, email: true, role: true, agentStatus: true, onDuty: true, lastLoginAt: true } });
  if (!agent || agent.role !== "AGENT") notFound();

  const query = await searchParams;
  const range: DateRangeKey = (PERIOD_KEYS as readonly string[]).includes(query.range ?? "") ? (query.range as DateRangeKey) : "7d";
  const from = query.from && isValidDateKey(query.from) ? query.from : undefined;
  const to = query.to && isValidDateKey(query.to) ? query.to : undefined;
  const section: HistorySection = (HISTORY_SECTIONS as readonly string[]).includes(query.section ?? "") ? (query.section as HistorySection) : "calls";
  const page = Math.max(1, Math.min(Number.parseInt(query.page ?? "1", 10) || 1, 100_000));
  const period = resolveDateRange(range, from, to);
  const periodLabel = range === "custom" ? `${from ?? todayDateKey()} to ${to ?? "today"}` : (PERIOD_OPTIONS.find((o) => o.value === range)?.label ?? "Last 7 days");

  const summary = await agentSummary(prisma, id, period);
  const table = await agentSection(prisma, id, period, section, page, todayDateKey());
  const pages = Math.max(1, Math.ceil(table.total / HISTORY_PAGE_SIZE));
  const canExport = can(session.user.effectiveRole, "agents.export");
  const base = new URLSearchParams({ range, ...(from ? { from } : {}), ...(to ? { to } : {}) });
  const tabHref = (s: HistorySection, p = 1) => `/admin/agents/${id}?${new URLSearchParams({ ...Object.fromEntries(base), section: s, page: String(p) })}`;
  const card = "rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-4 shadow-sm";
  const big = "mt-1 text-2xl font-semibold text-slate-900 dark:text-slate-100";
  const small = "text-xs text-slate-600 dark:text-slate-300";

  return (
    <div className="space-y-6">
      <div>
        <Link href="/admin/assignments" className="text-sm text-slate-600 dark:text-slate-300 hover:underline">Daily Assignments</Link>
        <h1 className="mt-1 text-2xl font-semibold text-slate-900 dark:text-slate-100">
          {agent.name}
          <span className={`ml-3 rounded-full px-2 py-0.5 align-middle text-xs font-medium ${agent.agentStatus === "ACTIVE" ? "bg-green-100 text-green-700 dark:bg-green-950 dark:text-green-400" : "bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-400"}`}>
            {agent.agentStatus === "ACTIVE" ? (agent.onDuty ? "Active, on duty" : "Active, off duty") : "Deactivated"}
          </span>
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
          {agent.email} · last sign-in {agent.lastLoginAt ? formatKarachi(agent.lastLoginAt) : "never"} · period: {periodLabel}
        </p>
      </div>

      <DashboardPeriodForm range={range} from={from} to={to} action={`/admin/agents/${id}`} />

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        <div className={card}><p className={small}>Calls made</p><p className={big}>{summary.calls}</p></div>
        <div className={card}><p className={small}>Sales (claimed)</p><p className={big}>{summary.sales.claimed}</p><p className={small}>{money(summary.sales.claimedAmount)}</p></div>
        <div className={card}><p className={small}>Sales voided</p><p className={big}>{summary.sales.voided}</p><p className={small}>{money(summary.sales.voidedAmount)} left out of revenue</p></div>
        <div className={card}><p className={small}>Callbacks set</p><p className={big}>{summary.callbacks.created}</p><p className={small}>{summary.callbacks.done} done · {summary.callbacks.open} open · {summary.callbacks.cancelled} cancelled</p></div>
        <div className={card}><p className={small}>Numbers assigned</p><p className={big}>{summary.assignments.given}</p><p className={small}>{summary.assignments.called} called · {summary.assignments.returned} returned · {summary.assignments.moved} moved</p></div>
      </div>

      {summary.outcomes.length > 0 && (
        <div className={card}>
          <p className="text-sm font-medium text-slate-900 dark:text-slate-100">Outcomes</p>
          <p className="mt-1 text-sm text-slate-700 dark:text-slate-200">{summary.outcomes.map((o) => `${o.label} ${o.n}`).join(" · ")}</p>
        </div>
      )}
      <div className={card}>
        <p className="text-sm font-medium text-slate-900 dark:text-slate-100">Old etaps call history (imported)</p>
        {summary.imported.linked ? (
          <p className="mt-1 text-sm text-slate-700 dark:text-slate-200">
            {summary.imported.total} calls in this period: {summary.imported.connected} connected, {summary.imported.noAnswer} no answer, {summary.imported.busy} busy.
            {summary.imported.first && ` From ${formatKarachi(summary.imported.first).slice(0, 10)} to ${formatKarachi(summary.imported.last!).slice(0, 10)}.`}
          </p>
        ) : (
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">No old calls are linked to this agent: either the history import has not been done, or this person&apos;s name was not confirmed as a current agent on the Call agent names screen.</p>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav className="flex flex-wrap gap-2" aria-label="Sections">
          {HISTORY_SECTIONS.map((s) => (
            <Link key={s} href={tabHref(s)} className={`rounded-md px-3 py-1.5 text-sm ${s === section ? "bg-slate-900 text-white dark:bg-slate-200 dark:text-slate-900" : "border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700"}`}>
              {SECTION_LABELS[s]}
            </Link>
          ))}
        </nav>
        {canExport && (
          <a href={`/api/agents/${id}/export?${new URLSearchParams({ ...Object.fromEntries(base), section })}`} className="rounded-md border border-slate-300 dark:border-slate-600 px-3 py-1.5 text-sm hover:bg-slate-50 dark:hover:bg-slate-700">
            Download {SECTION_LABELS[section]} as CSV
          </a>
        )}
      </div>

      <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 shadow-sm">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300">
            <tr>{table.columns.map((c) => (<th key={c} className="px-3 py-2 font-medium whitespace-nowrap">{c}</th>))}</tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
            {table.rows.map((r, i) => (
              <tr key={i}>{r.map((cell, j) => (<td key={j} className="px-3 py-2 align-top">{cell}</td>))}</tr>
            ))}
            {table.rows.length === 0 && (<tr><td colSpan={table.columns.length} className="px-3 py-8 text-center text-slate-600 dark:text-slate-300">Nothing in this period.</td></tr>)}
          </tbody>
        </table>
      </div>
      {pages > 1 && (
        <div className="flex items-center gap-4 text-sm">
          {page > 1 && <Link href={tabHref(section, page - 1)} className="underline">Previous</Link>}
          <span className="text-slate-600 dark:text-slate-300">Page {page} of {pages} ({table.total} rows)</span>
          {page < pages && <Link href={tabHref(section, page + 1)} className="underline">Next</Link>}
        </div>
      )}
    </div>
  );
}
