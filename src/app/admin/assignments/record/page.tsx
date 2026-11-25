import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/dal";
import { can } from "@/lib/permissions";
import { isValidDateKey, todayDateKey } from "@/lib/time";
import { isValidId } from "@/lib/validation";
import { RECORD_PAGE_SIZE, RECORD_STATUSES, recordPage, type RecordStatus } from "@/lib/assign/record-db";

type Query = { agent?: string; from?: string; to?: string; status?: string; q?: string; page?: string };
const STATUS_LABELS: Record<RecordStatus, string> = { all: "Any status", pending: "Pending", called: "Called", returned: "Returned to pool", moved: "Moved to another agent" };

// The assigned-numbers record (Owner and Manager): every assignment, searchable, with how it was made and by whom.
export default async function AssignmentRecordPage({ searchParams }: { searchParams: Promise<Query> }) {
  const session = await requirePermission("assignments.view");
  const query = await searchParams;
  const today = todayDateKey();
  const agentId = query.agent && isValidId(query.agent) ? query.agent : undefined;
  const from = query.from && isValidDateKey(query.from) ? query.from : undefined;
  const to = query.to && isValidDateKey(query.to) ? query.to : undefined;
  const status: RecordStatus = (RECORD_STATUSES as readonly string[]).includes(query.status ?? "") ? (query.status as RecordStatus) : "all";
  const q = (query.q ?? "").slice(0, 60);
  const page = Math.max(1, Math.min(Number.parseInt(query.page ?? "1", 10) || 1, 100_000));
  const agents = await prisma.user.findMany({ where: { role: "AGENT" }, select: { id: true, name: true, agentStatus: true }, orderBy: { name: "asc" } });
  const { total, lines } = await recordPage(prisma, { agentId, from, to, status, q }, page, today);
  const pages = Math.max(1, Math.ceil(total / RECORD_PAGE_SIZE));
  const canExport = can(session.user.effectiveRole, "assignments.export");
  const params = new URLSearchParams();
  if (agentId) params.set("agent", agentId);
  if (from) params.set("from", from);
  if (to) params.set("to", to);
  if (status !== "all") params.set("status", status);
  if (q) params.set("q", q);
  const withPage = (p: number) => `/admin/assignments/record?${new URLSearchParams({ ...Object.fromEntries(params), page: String(p) })}`;
  const input = "mt-1 rounded-md border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-700 px-3 py-2 text-sm text-slate-900 dark:text-slate-100";
  const lab = "block text-xs font-medium text-slate-600 dark:text-slate-300";
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900 dark:text-slate-100">Assigned numbers record</h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
            {total.toLocaleString("en-US")} assignments match. <Link href="/admin/assignments" className="underline">Daily Assignments</Link>
          </p>
        </div>
        {canExport && (
          <a href={`/api/assignments/export?${params}`} className="rounded-md border border-slate-300 dark:border-slate-600 px-3 py-2 text-sm hover:bg-slate-50 dark:hover:bg-slate-700">Download CSV</a>
        )}
      </div>
      <form className="flex flex-wrap items-end gap-3" action="/admin/assignments/record">
        <div>
          <label className={lab} htmlFor="agent">Agent</label>
          <select id="agent" name="agent" defaultValue={agentId ?? ""} className={input}>
            <option value="">All agents</option>
            {agents.map((a) => (<option key={a.id} value={a.id}>{a.name}{a.agentStatus === "ACTIVE" ? "" : " (deactivated)"}</option>))}
          </select>
        </div>
        <div><label className={lab} htmlFor="from">From</label><input id="from" type="date" name="from" defaultValue={from} className={input} /></div>
        <div><label className={lab} htmlFor="to">To</label><input id="to" type="date" name="to" defaultValue={to} className={input} /></div>
        <div>
          <label className={lab} htmlFor="status">Status</label>
          <select id="status" name="status" defaultValue={status} className={input}>
            {RECORD_STATUSES.map((s) => (<option key={s} value={s}>{STATUS_LABELS[s]}</option>))}
          </select>
        </div>
        <div><label className={lab} htmlFor="q">Phone or name</label><input id="q" name="q" defaultValue={q} className={input} placeholder="0300 1234567" /></div>
        <button type="submit" className="rounded-md border border-slate-300 dark:border-slate-600 px-3 py-2 text-sm hover:bg-slate-50 dark:hover:bg-slate-700">Show</button>
        {params.size > 0 && <Link href="/admin/assignments/record" className="text-sm text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100">Reset</Link>}
      </form>
      <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 shadow-sm">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300">
            <tr>{["Date", "Phone", "Customer", "Agent", "How assigned", "Status", "Assigned by"].map((h) => (<th key={h} className="px-3 py-2 font-medium whitespace-nowrap">{h}</th>))}</tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
            {lines.map((l) => (
              <tr key={l.id}>
                <td className="px-3 py-2 whitespace-nowrap">{l.assignDate}</td>
                <td className="px-3 py-2 whitespace-nowrap">{l.phone}</td>
                <td className="px-3 py-2">{l.customerName}</td>
                <td className="px-3 py-2">{l.agent}</td>
                <td className="px-3 py-2">
                  {l.how}{l.carriedDays > 0 && l.how === "Carried forward" ? ` (${l.carriedDays}d)` : ""}
                  {l.movedFrom && <span className="block text-xs text-slate-500 dark:text-slate-400">from {l.movedFrom}</span>}
                  {l.override && <span className="block text-xs text-amber-700 dark:text-amber-400">Owner override: {l.override}</span>}
                </td>
                <td className="px-3 py-2">{l.status}</td>
                <td className="px-3 py-2">{l.assignedBy}</td>
              </tr>
            ))}
            {lines.length === 0 && (<tr><td colSpan={7} className="px-3 py-8 text-center text-slate-600 dark:text-slate-300">Nothing matches.</td></tr>)}
          </tbody>
        </table>
      </div>
      {pages > 1 && (
        <div className="flex items-center gap-4 text-sm">
          {page > 1 && <Link href={withPage(page - 1)} className="underline">Previous</Link>}
          <span className="text-slate-600 dark:text-slate-300">Page {page} of {pages}</span>
          {page < pages && <Link href={withPage(page + 1)} className="underline">Next</Link>}
        </div>
      )}
    </div>
  );
}
