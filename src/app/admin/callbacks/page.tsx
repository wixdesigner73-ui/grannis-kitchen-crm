import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/dal";
import { can } from "@/lib/permissions";
import { formatKarachi } from "@/lib/time";
import { ThemedSelect } from "@/components/themed-select";
import { CorrectDispositionForm, type CorrectionStatus } from "@/components/correct-disposition-form";
import { correctionStatuses, latestCallIdOf } from "@/lib/correction/db";
import { CALLBACK_LIST_LIMIT, openCallbacks, UNASSIGNED, type CallbackRow } from "@/lib/team/callbacks-db";

// Every agent's open callbacks on one screen (Owner and Manager). Read-only: the agent works them from their own
// Callbacks screen. Callbacks of customers with no assigned agent show as "Unassigned".
export const dynamic = "force-dynamic";

export default async function AllCallbacksPage({ searchParams }: { searchParams: Promise<{ agent?: string; notice?: string }> }) {
  const session = await requirePermission("callbacks.viewAll");
  const isOwner = can(session.user.effectiveRole, "legacyAdmin.area");
  const { agent: agentParam, notice } = await searchParams;
  const canCorrect = can(session.user.effectiveRole, "calls.correct");
  const agents = await prisma.user.findMany({ where: { role: "AGENT" }, select: { id: true, name: true }, orderBy: { name: "asc" } });
  const agent = agentParam === UNASSIGNED || agents.some((a) => a.id === agentParam) ? agentParam : undefined;
  const sections = await openCallbacks(prisma, { agent });
  const statuses: CorrectionStatus[] = canCorrect ? await correctionStatuses(prisma) : [];
  const latestIds = canCorrect ? await latestCallIdOf(prisma, [...sections.overdue, ...sections.today, ...sections.upcoming].map((r) => r.customerId)) : new Set<string>();
  const correction = canCorrect ? { statuses, latestIds, returnTo: agent ? "/admin/callbacks?agent=" + agent : "/admin/callbacks" } : null;

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900 dark:text-slate-100">Callbacks, all agents</h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">Open callbacks that are overdue, due today and coming up.</p>
      </div>

      {notice === "corrected" && <p role="status" className="rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950 p-3 text-sm text-emerald-800 dark:text-emerald-200">The disposition was corrected.</p>}

      <form className="flex flex-wrap items-end gap-3" action="/admin/callbacks">
        <div>
          <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">Agent</label>
          <ThemedSelect
            name="agent"
            defaultValue={agent ?? ""}
            placeholder="All agents"
            options={[...agents.map((a) => ({ value: a.id, label: a.name })), { value: UNASSIGNED, label: "Unassigned" }]}
            className="mt-1 w-48"
          />
        </div>
        <button type="submit" className="rounded-md border border-slate-300 dark:border-slate-600 px-3 py-2 text-sm hover:bg-slate-50 dark:hover:bg-slate-700">
          Show
        </button>
        {agent && (
          <Link href="/admin/callbacks" className="text-sm text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100">
            Reset
          </Link>
        )}
      </form>

      <Section title="Overdue" tone="red" rows={sections.overdue} count={sections.counts.overdue} isOwner={isOwner} correction={correction} />
      <Section title="Due today" tone="amber" rows={sections.today} count={sections.counts.today} isOwner={isOwner} correction={correction} />
      <Section title="Upcoming" tone="slate" rows={sections.upcoming} count={sections.counts.upcoming} isOwner={isOwner} correction={correction} />
    </div>
  );
}

const TONES = {
  red: "border-red-200 dark:border-red-800",
  amber: "border-amber-300 dark:border-amber-700",
  slate: "border-slate-200 dark:border-slate-700",
} as const;

type Correction = { statuses: CorrectionStatus[]; latestIds: Set<string>; returnTo: string } | null;

function Section({ title, tone, rows, count, isOwner, correction }: { title: string; tone: keyof typeof TONES; rows: CallbackRow[]; count: number; isOwner: boolean; correction: Correction }) {
  const th = "px-4 py-2 font-medium";
  return (
    <section aria-label={title}>
      <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
        {title} ({count})
      </h2>
      <div className={`mt-3 overflow-x-auto rounded-xl border bg-white dark:bg-slate-800 shadow-sm ${TONES[tone]}`}>
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300">
            <tr>
              <th className={th}>Due</th>
              <th className={th}>Customer</th>
              <th className={th}>Phone</th>
              <th className={th}>Agent</th>
              {correction && <th className={th}>Correction</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-slate-100 dark:border-slate-800 last:border-0">
                <td className="px-4 py-2 whitespace-nowrap text-slate-600 dark:text-slate-300">{formatKarachi(r.dueDate)}</td>
                <td className="px-4 py-2 text-slate-900 dark:text-slate-100">
                  {isOwner ? (
                    <Link href={`/admin/customers/${r.customerId}`} className="hover:underline">
                      {r.customerName}
                    </Link>
                  ) : (
                    r.customerName
                  )}
                </td>
                <td className="px-4 py-2 text-slate-600 dark:text-slate-300">{r.customerPhone}</td>
                <td className="px-4 py-2 text-slate-600 dark:text-slate-300">{r.agentName ?? "Unassigned"}</td>
                {correction && (
                  <td className="px-4 py-2">
                    {r.sourceCall ? (
                      <CorrectDispositionForm callLogId={r.sourceCall.id} currentKey={r.sourceCall.outcomeKey} currentLabel={correction.statuses.find((s) => s.key === r.sourceCall?.outcomeKey)?.label ?? r.sourceCall.outcomeKey} statuses={correction.statuses} returnTo={correction.returnTo} isLatestCall={correction.latestIds.has(r.sourceCall.id)} />
                    ) : (
                      <span className="text-xs text-slate-500 dark:text-slate-400">-</span>
                    )}
                  </td>
                )}
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={correction ? 5 : 4} className="px-4 py-5 text-center text-slate-600 dark:text-slate-300">
                  None.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {count > rows.length && <p className="mt-2 text-xs text-slate-600 dark:text-slate-300">Showing the first {CALLBACK_LIST_LIMIT} of {count}. Filter by agent to see fewer.</p>}
    </section>
  );
}
