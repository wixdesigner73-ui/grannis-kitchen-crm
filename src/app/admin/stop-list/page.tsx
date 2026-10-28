import { notFound } from "next/navigation";
import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/dal";
import { can } from "@/lib/permissions";
import { isSwitchOn } from "@/lib/settings/store";
import { isStopReason } from "@/lib/rules/stop-list";
import { STOP_REASONS, STOP_REASON_LABELS } from "@/lib/rules/types";
import { formatKarachi } from "@/lib/time";
import { AddStopForm, ClearStopForm, FixNumberForm } from "@/components/stop-list-forms";

// Everyone who must not be contacted, with the reason. Only the Owner and the Manager see it, add to it, clear entries
// (with a written note) or download it; agents can only add through a disposition. Exists only while the rules are ON.
type Query = { reason?: string; q?: string; notice?: string; name?: string; still?: string };
const short = (v: string | undefined) => (v ?? "").slice(0, 80);

export default async function StopListPage({ searchParams }: { searchParams: Promise<Query> }) {
  const session = await requirePermission("stoplist.view");
  if (!(await isSwitchOn("RULES_MODE", prisma))) notFound();
  const query = await searchParams;
  const reason = isStopReason(query.reason) ? query.reason : null;
  const search = short(query.q).trim();
  const canClear = can(session.user.effectiveRole, "stoplist.clear");
  const canDownload = can(session.user.effectiveRole, "stoplist.download");
  const canFix = can(session.user.effectiveRole, "customers.fixPhones");

  const [counts, entries] = await Promise.all([
    prisma.stopListEntry.groupBy({ by: ["reason"], where: { clearedAt: null }, _count: { _all: true } }),
    prisma.stopListEntry.findMany({
      where: {
        clearedAt: null,
        ...(reason ? { reason } : {}),
        ...(search ? { customer: { OR: [{ name: { contains: search, mode: "insensitive" } }, { phone: { contains: search } }] } } : {}),
      },
      orderBy: [{ addedAt: "desc" }],
      take: 200,
      include: { customer: { select: { id: true, name: true, phone: true } } },
    }),
  ]);
  const people = await prisma.user.findMany({ where: { id: { in: [...new Set(entries.map((e) => e.addedById).filter((x): x is string => !!x))] } }, select: { id: true, name: true } });
  const nameOf = new Map(people.map((p) => [p.id, p.name]));
  const countOf = (r: string) => counts.find((c) => c.reason === r)?._count._all ?? 0;
  const total = counts.reduce((n, c) => n + c._count._all, 0);
  const notice = query.notice === "cleared" ? `${short(query.name)} was taken off the Stop list${query.still ? " for that reason, but is still on it for another reason" : ""}.` : null;
  const card = "rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-4 shadow-sm space-y-3";
  const th = "py-1 pr-4 text-xs font-medium text-slate-500 dark:text-slate-400";
  const td = "py-2 pr-4 align-top text-sm text-slate-700 dark:text-slate-200";

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900 dark:text-slate-100">Stop list</h1>
        <p className="mt-1 max-w-3xl text-sm text-slate-600 dark:text-slate-300">
          People who are never called and never sent WhatsApp, and never put on any list. Clearing someone needs a written note, and every move in or out is recorded. {total} customer entr{total === 1 ? "y" : "ies"} active.
        </p>
      </div>

      {notice && (
        <p role="status" className="rounded-lg border border-green-300 dark:border-green-700 bg-green-50 dark:bg-green-900/20 px-4 py-2 text-sm text-green-900 dark:text-green-200">
          {notice}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Link href="/admin/stop-list" className={`rounded-full border px-3 py-1 ${!reason ? "border-slate-900 dark:border-slate-200 font-medium" : "border-slate-300 dark:border-slate-600"} text-slate-800 dark:text-slate-100`}>
          All ({total})
        </Link>
        {STOP_REASONS.map((r) => (
          <Link key={r} href={`/admin/stop-list?reason=${r}`} className={`rounded-full border px-3 py-1 ${reason === r ? "border-slate-900 dark:border-slate-200 font-medium" : "border-slate-300 dark:border-slate-600"} text-slate-800 dark:text-slate-100`}>
            {STOP_REASON_LABELS[r]} ({countOf(r)})
          </Link>
        ))}
        {canDownload && (
          <a href={`/api/stop-list/download${reason ? `?reason=${reason}` : ""}`} className="ml-auto rounded-md border border-slate-300 dark:border-slate-600 px-3 py-1 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-700">
            Download {reason ? STOP_REASON_LABELS[reason] : "all"} (CSV)
          </a>
        )}
      </div>

      <form method="get" className="flex items-center gap-2">
        {reason && <input type="hidden" name="reason" value={reason} />}
        <input name="q" defaultValue={search} placeholder="Search name or phone" className="rounded-md border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-700 px-3 py-1.5 text-sm text-slate-900 dark:text-slate-100" />
        <button type="submit" className="rounded-md border border-slate-300 dark:border-slate-600 px-3 py-1.5 text-sm text-slate-800 dark:text-slate-100">
          Search
        </button>
      </form>

      <section className={card}>
        {entries.length === 0 ? (
          <p className="text-sm text-slate-600 dark:text-slate-300">Nobody matches.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full text-left">
              <thead>
                <tr>
                  <th className={th}>Customer</th>
                  <th className={th}>Reason</th>
                  <th className={th}>Note</th>
                  <th className={th}>Added</th>
                  {canClear && <th className={th}>Clear</th>}
                </tr>
              </thead>
              <tbody>
                {entries.map((e) => (
                  <tr key={e.id} className="border-t border-slate-100 dark:border-slate-700/50">
                    <td className={td}>
                      <div className="font-medium">{e.customer.name}</div>
                      <div className="text-xs text-slate-500 dark:text-slate-400">{e.customer.phone}</div>
                    </td>
                    <td className={td}>{STOP_REASON_LABELS[e.reason]}</td>
                    <td className={td}>{e.note ?? ""}</td>
                    <td className={td}>
                      {formatKarachi(e.addedAt)} · {e.source.toLowerCase()}
                      {e.addedById && nameOf.get(e.addedById) ? ` · ${nameOf.get(e.addedById)}` : ""}
                    </td>
                    {canClear && (
                      <td className={td}>
                        <ClearStopForm id={e.id} />
                        {e.reason === "WRONG_NUMBER" && canFix && (
                          <div className="mt-2">
                            <FixNumberForm customerId={e.customer.id} />
                          </div>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {entries.length === 200 && <p className="text-xs text-slate-500 dark:text-slate-400">Showing the first 200. Filter or search to narrow it down; the download has everyone.</p>}
      </section>

      <section className={card}>
        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Add someone to the Stop list</h2>
        <AddStopForm reasons={STOP_REASONS.map((r) => ({ value: r, label: STOP_REASON_LABELS[r] }))} />
      </section>
    </div>
  );
}
