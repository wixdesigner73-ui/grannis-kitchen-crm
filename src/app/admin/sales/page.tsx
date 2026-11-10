import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/dal";
import { formatKarachi } from "@/lib/time";
import { formatItems } from "@/lib/team/revenue";
import { can } from "@/lib/permissions";
import { CorrectDispositionForm } from "@/components/correct-disposition-form";
import { CorrectionNote } from "@/components/correction-note";
import { correctionStatuses, latestCallIdOf } from "@/lib/correction/db";

// Record a sale for an agent (Owner and Manager): find the customer, then record it on the next screen. Below, the sales
// already recorded this way, so nothing is recorded twice by accident.
export const dynamic = "force-dynamic";

export default async function SalesForAgentsPage({ searchParams }: { searchParams: Promise<{ q?: string; notice?: string; to?: string }> }) {
  const session = await requirePermission("sales.recordForAgent");
  const canCorrect = can(session.user.effectiveRole, "calls.correct");
  const query = await searchParams;
  const q = (query.q ?? "").trim().slice(0, 60);
  // Phones are stored as typed ("0341-2482229") and as +92 numbers, so match the digits against the +92 form (without the leading 0 or 92).
  const tail = q.replace(/\D/g, "").replace(/^0+/, "").replace(/^92/, "");
  const found =
    q.length >= 3
      ? await prisma.customer.findMany({
          where: { OR: [{ name: { contains: q, mode: "insensitive" } }, { phone: { contains: q } }, ...(tail.length >= 3 ? [{ phoneE164: { contains: tail } }] : [])] },
          select: { id: true, name: true, phone: true, lastOrderDate: true },
          orderBy: { name: "asc" },
          take: 20,
        })
      : [];
  const recent = await prisma.callLog.findMany({
    where: { recordedById: { not: null } },
    orderBy: { createdAt: "desc" },
    take: 30,
    select: {
      id: true,
      createdAt: true,
      notes: true,
      outcomeKey: true,
      originalOutcomeKey: true,
      correctedAt: true,
      correctionNote: true,
      correctedBy: { select: { name: true } },
      customerId: true,
      agent: { select: { name: true } },
      recordedBy: { select: { name: true } },
      customer: { select: { name: true, phone: true } },
      resultingOrder: { select: { totalAmount: true, voidedAt: true, items: { select: { quantity: true, product: { select: { name: true } } } } } },
    },
  });
  const statuses = canCorrect ? await correctionStatuses(prisma) : [];
  const latestIds = canCorrect ? await latestCallIdOf(prisma, recent.map((r) => r.customerId)) : new Set<string>();
  const labelOf = (key: string | null) => (key ? (statuses.find((s) => s.key === key)?.label ?? key) : null);
  const th = "px-4 py-2 font-medium";
  const notice = query.notice === "recorded" ? `Recorded. The sale counts for ${(query.to ?? "the agent").slice(0, 80)}.` : query.notice === "corrected" ? "The disposition was corrected. A voided order no longer counts in revenue." : null;

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900 dark:text-slate-100">Record a sale for an agent</h1>
        <p className="mt-1 max-w-3xl text-sm text-slate-600 dark:text-slate-300">
          Use this when a customer ordered after a No Answer and the agent can no longer record it. The sale is credited to the agent you choose, shows &ldquo;recorded by&rdquo; you, and needs a note. Commission is decided later.
        </p>
      </div>

      {notice && (
        <p role="status" className="rounded-lg border border-green-300 dark:border-green-700 bg-green-50 dark:bg-green-900/20 px-4 py-2 text-sm text-green-900 dark:text-green-200">
          {notice}
        </p>
      )}

      <form className="flex flex-wrap items-end gap-3" action="/admin/sales">
        <div>
          <label htmlFor="q" className="block text-xs font-medium text-slate-600 dark:text-slate-300">
            Find the customer (name or phone, at least 3 characters)
          </label>
          <input
            id="q"
            name="q"
            defaultValue={q}
            maxLength={60}
            className="mt-1 w-72 rounded-md border border-slate-300 dark:border-slate-600 px-3 py-2 text-sm bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100"
          />
        </div>
        <button type="submit" className="rounded-md border border-slate-300 dark:border-slate-600 px-3 py-2 text-sm hover:bg-slate-50 dark:hover:bg-slate-700">
          Search
        </button>
      </form>

      {q.length >= 3 && (
        <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 shadow-sm">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300">
              <tr>
                <th className={th}>Customer</th>
                <th className={th}>Phone</th>
                <th className={th}>Last order</th>
                <th className={th}></th>
              </tr>
            </thead>
            <tbody>
              {found.map((c) => (
                <tr key={c.id} className="border-b border-slate-100 dark:border-slate-800 last:border-0">
                  <td className="px-4 py-2 text-slate-900 dark:text-slate-100">{c.name}</td>
                  <td className="px-4 py-2 text-slate-600 dark:text-slate-300">{c.phone}</td>
                  <td className="px-4 py-2 text-slate-600 dark:text-slate-300">{c.lastOrderDate ? formatKarachi(c.lastOrderDate).slice(0, 10) : "-"}</td>
                  <td className="px-4 py-2">
                    <Link href={`/admin/sales/new?customer=${c.id}`} className="text-slate-900 dark:text-slate-100 underline">
                      Record a sale
                    </Link>
                  </td>
                </tr>
              ))}
              {found.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-4 py-5 text-center text-slate-600 dark:text-slate-300">
                    Nobody matches that search.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      <section aria-label="Recorded for agents">
        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Recorded for agents (latest {recent.length})</h2>
        <div className="mt-3 overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 shadow-sm">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300">
              <tr>
                <th className={th}>Time</th>
                <th className={th}>Credited to</th>
                <th className={th}>Recorded by</th>
                <th className={th}>Customer</th>
                <th className={th}>Products</th>
                <th className={th}>Amount</th>
                <th className={th}>Note</th>
                {canCorrect && <th className={th}>Correction</th>}
              </tr>
            </thead>
            <tbody>
              {recent.map((r) => (
                <tr key={r.id} className="border-b border-slate-100 dark:border-slate-800 last:border-0 align-top">
                  <td className="px-4 py-2 whitespace-nowrap text-slate-600 dark:text-slate-300">{formatKarachi(r.createdAt)}</td>
                  <td className="px-4 py-2 text-slate-900 dark:text-slate-100">{r.agent.name}</td>
                  <td className="px-4 py-2 text-slate-600 dark:text-slate-300">{r.recordedBy?.name ?? "-"}</td>
                  <td className="px-4 py-2 text-slate-900 dark:text-slate-100">
                    {r.customer.name}
                    <span className="block text-xs text-slate-500 dark:text-slate-400">{r.customer.phone}</span>
                  </td>
                  <td className="px-4 py-2 text-slate-600 dark:text-slate-300">{formatItems(r.resultingOrder?.items.map((i) => ({ name: i.product.name, quantity: i.quantity })) ?? [])}</td>
                  <td className="px-4 py-2 whitespace-nowrap text-slate-900 dark:text-slate-100">Rs. {Number(r.resultingOrder?.totalAmount ?? 0).toLocaleString("en-PK", { maximumFractionDigits: 0 })}</td>
                  <td className="px-4 py-2 text-slate-600 dark:text-slate-300">
                    {r.notes}
                    <CorrectionNote correctedByName={r.correctedBy?.name} originalLabel={labelOf(r.originalOutcomeKey)} correctedAt={r.correctedAt} note={r.correctionNote} voided={!!r.resultingOrder?.voidedAt} />
                  </td>
                  {canCorrect && (
                    <td className="px-4 py-2">
                      <CorrectDispositionForm callLogId={r.id} currentKey={r.outcomeKey} currentLabel={labelOf(r.outcomeKey) ?? r.outcomeKey} statuses={statuses} orderAmountLabel={r.resultingOrder && !r.resultingOrder.voidedAt ? "Rs. " + Number(r.resultingOrder.totalAmount).toLocaleString("en-PK", { maximumFractionDigits: 0 }) : null} returnTo="/admin/sales" isLatestCall={latestIds.has(r.id)} />
                    </td>
                  )}
                </tr>
              ))}
              {recent.length === 0 && (
                <tr>
                  <td colSpan={canCorrect ? 8 : 7} className="px-4 py-5 text-center text-slate-600 dark:text-slate-300">
                    None yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
