import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { ThemedSelect } from "@/components/themed-select";
import { getCallActivity, CALL_ACTIVITY_PAGE_SIZE, type DateRangeKey } from "@/lib/call-activity";
import { hasPermission, requirePermission } from "@/lib/dal";
import { CorrectDispositionForm } from "@/components/correct-disposition-form";
import { CorrectionNote } from "@/components/correction-note";
import { correctionStatuses, latestCallIdOf } from "@/lib/correction/db";

const RANGE_OPTIONS: { value: DateRangeKey; label: string }[] = [
  { value: "today", label: "Today" },
  { value: "yesterday", label: "Yesterday" },
  { value: "7d", label: "Last 7 Days" },
  { value: "custom", label: "Custom Range" },
];

function formatDateTime(d: Date) {
  return d.toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

export default async function CallActivityPage({
  searchParams,
}: {
  searchParams: Promise<{ range?: string; from?: string; to?: string; agentId?: string; outcome?: string; page?: string; notice?: string }>;
}) {
  await requirePermission("callActivity.view"); // Owner and Manager (T-CORRECT)
  const canCorrect = !!(await hasPermission("calls.correct"));
  const { range: rangeParam, from, to, agentId, outcome, page: pageParam, notice } = await searchParams;
  const range: DateRangeKey = (["today", "yesterday", "7d", "custom"] as readonly DateRangeKey[]).includes(rangeParam as DateRangeKey)
    ? (rangeParam as DateRangeKey)
    : "today";
  const page = Math.max(1, Number(pageParam) || 1);

  const [{ total, rows }, agents, statusRules] = await Promise.all([
    getCallActivity({ range, from, to, agentId, outcome, page }),
    prisma.user.findMany({ where: { role: "AGENT" }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    correctionStatuses(prisma),
  ]);
  const latestIds = canCorrect ? await latestCallIdOf(prisma, rows.map((r) => r.customer.id)) : new Set<string>();
  const labelOf = (key: string | null) => (key ? (statusRules.find((s) => s.key === key)?.label ?? key) : null);

  const totalPages = Math.max(1, Math.ceil(total / CALL_ACTIVITY_PAGE_SIZE));
  const outcomeLabel = outcome ? statusRules.find((s) => s.key === outcome)?.label : null;

  const queryWithPage = (p: number) => {
    const params = new URLSearchParams();
    params.set("range", range);
    if (range === "custom") {
      if (from) params.set("from", from);
      if (to) params.set("to", to);
    }
    if (agentId) params.set("agentId", agentId);
    if (outcome) params.set("outcome", outcome);
    params.set("page", String(p));
    return `/admin/reports/calls?${params.toString()}`;
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900 dark:text-slate-100">Call Activity</h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
          {outcomeLabel ? `${total} "${outcomeLabel}" calls` : `${total} calls`} found
        </p>
      </div>

      {notice === "corrected" && <p role="status" className="rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950 p-3 text-sm text-emerald-800 dark:text-emerald-200">The disposition was corrected.</p>}

      <form className="flex flex-wrap items-end gap-3" action="/admin/reports/calls">
        <div>
          <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">Date range</label>
          <ThemedSelect name="range" defaultValue={range} placeholder="Today" options={RANGE_OPTIONS} className="mt-1 w-40" />
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">From (custom)</label>
          <input
            type="date"
            name="from"
            defaultValue={from}
            className="mt-1 rounded-md border border-slate-300 dark:border-slate-600 px-3 py-2 text-sm bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">To (custom)</label>
          <input
            type="date"
            name="to"
            defaultValue={to}
            className="mt-1 rounded-md border border-slate-300 dark:border-slate-600 px-3 py-2 text-sm bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">Agent</label>
          <ThemedSelect
            name="agentId"
            defaultValue={agentId ?? ""}
            placeholder="All agents"
            options={agents.map((a) => ({ value: a.id, label: a.name }))}
            className="mt-1 w-44"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">Outcome</label>
          <ThemedSelect
            name="outcome"
            defaultValue={outcome ?? ""}
            placeholder="All outcomes"
            options={statusRules.map((s) => ({ value: s.key, label: s.label }))}
            className="mt-1 w-44"
          />
        </div>
        <button type="submit" className="rounded-md border border-slate-300 dark:border-slate-600 px-3 py-2 text-sm hover:bg-slate-50 dark:hover:bg-slate-700">
          Apply filters
        </button>
        {(agentId || outcome || range !== "today") && (
          <Link href="/admin/reports/calls" className="text-sm text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100">
            Reset
          </Link>
        )}
      </form>

      <div className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 shadow-sm">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300">
            <tr>
              <th className="px-4 py-2 font-medium">Customer</th>
              <th className="px-4 py-2 font-medium">Phone</th>
              <th className="px-4 py-2 font-medium">Outcome</th>
              <th className="px-4 py-2 font-medium">Agent</th>
              <th className="px-4 py-2 font-medium">Date / Time</th>
              {canCorrect && <th className="px-4 py-2 font-medium">Correction</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-slate-100 dark:border-slate-800 last:border-0 hover:bg-slate-50 dark:hover:bg-slate-700">
                <td className="px-4 py-2">
                  <Link href={`/admin/customers/${r.customer.id}`} className="text-slate-900 dark:text-slate-100 hover:underline">
                    {r.customer.name}
                  </Link>
                </td>
                <td className="px-4 py-2 text-slate-600 dark:text-slate-300">{r.customer.phone}</td>
                <td className="px-4 py-2 text-slate-600 dark:text-slate-300">
                  {labelOf(r.outcomeKey)}
                  <CorrectionNote correctedByName={r.correctedBy?.name} originalLabel={labelOf(r.originalOutcomeKey)} correctedAt={r.correctedAt} note={r.correctionNote} recordedByName={r.recordedBy?.name} voided={!!r.resultingOrder?.voidedAt} />
                </td>
                <td className="px-4 py-2 text-slate-600 dark:text-slate-300">{r.agent.name}</td>
                <td className="px-4 py-2 text-slate-600 dark:text-slate-300">{formatDateTime(r.createdAt)}</td>
                {canCorrect && (
                  <td className="px-4 py-2">
                    <CorrectDispositionForm
                      callLogId={r.id}
                      currentKey={r.outcomeKey}
                      currentLabel={labelOf(r.outcomeKey) ?? r.outcomeKey}
                      statuses={statusRules}
                      orderAmountLabel={r.resultingOrder && !r.resultingOrder.voidedAt ? `Rs. ${Number(r.resultingOrder.totalAmount).toLocaleString("en-PK", { maximumFractionDigits: 0 })}` : null}
                      returnTo={queryWithPage(page)}
                      isLatestCall={latestIds.has(r.id)}
                    />
                  </td>
                )}
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={canCorrect ? 6 : 5} className="px-4 py-8 text-center text-slate-600 dark:text-slate-300">
                  No calls match these filters.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {totalPages > 1 && (
        <div className="flex items-center justify-between text-sm text-slate-600 dark:text-slate-300">
          <span>
            Page {page} of {totalPages}
          </span>
          <div className="flex gap-2">
            {page > 1 && (
              <Link href={queryWithPage(page - 1)} className="rounded-md border border-slate-300 dark:border-slate-600 px-3 py-1 hover:bg-slate-50 dark:hover:bg-slate-700">
                Previous
              </Link>
            )}
            {page < totalPages && (
              <Link href={queryWithPage(page + 1)} className="rounded-md border border-slate-300 dark:border-slate-600 px-3 py-1 hover:bg-slate-50 dark:hover:bg-slate-700">
                Next
              </Link>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
