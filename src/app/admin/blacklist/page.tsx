import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/dal";
import { can } from "@/lib/permissions";
import { formatKarachi } from "@/lib/time";
import { BLACKLIST_PAGE_SIZE, blacklistedCustomers } from "@/lib/team/blacklist-db";

// The numbers that are never called again, with the reason, the date and the agent who put them there (Owner and Manager).
// Read-only, and it works with the new rules switched off: the reason then comes from the call that blacklisted the customer.
export const dynamic = "force-dynamic";

export default async function BlacklistPage({ searchParams }: { searchParams: Promise<{ q?: string; page?: string }> }) {
  const session = await requirePermission("blacklist.view");
  const isOwner = can(session.user.effectiveRole, "legacyAdmin.area");
  const query = await searchParams;
  const q = (query.q ?? "").trim().slice(0, 60);
  const page = Math.max(1, Math.min(Number.parseInt(query.page ?? "1", 10) || 1, 10_000));
  const { total, rows } = await blacklistedCustomers(prisma, { q, page });
  const totalPages = Math.max(1, Math.ceil(total / BLACKLIST_PAGE_SIZE));
  const link = (p: number) => `/admin/blacklist?${new URLSearchParams({ ...(q ? { q } : {}), page: String(p) }).toString()}`;
  const th = "px-4 py-2 font-medium";

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900 dark:text-slate-100">Blacklisted numbers</h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
          {total} customers are never called. &ldquo;Not recorded&rdquo; means the customer was blacklisted by an import or by hand, so the CRM has no call to point to.
        </p>
      </div>

      <form className="flex flex-wrap items-end gap-3" action="/admin/blacklist">
        <div>
          <label htmlFor="q" className="block text-xs font-medium text-slate-600 dark:text-slate-300">
            Search name or phone
          </label>
          <input
            id="q"
            name="q"
            defaultValue={q}
            maxLength={60}
            className="mt-1 w-64 rounded-md border border-slate-300 dark:border-slate-600 px-3 py-2 text-sm bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100"
          />
        </div>
        <button type="submit" className="rounded-md border border-slate-300 dark:border-slate-600 px-3 py-2 text-sm hover:bg-slate-50 dark:hover:bg-slate-700">
          Search
        </button>
        {q && (
          <Link href="/admin/blacklist" className="text-sm text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100">
            Reset
          </Link>
        )}
      </form>

      <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 shadow-sm">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300">
            <tr>
              <th className={th}>Customer</th>
              <th className={th}>Phone</th>
              <th className={th}>Reason</th>
              <th className={th}>Date</th>
              <th className={th}>Agent</th>
              <th className={th}>Note</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.customerId} className="border-b border-slate-100 dark:border-slate-800 last:border-0 align-top">
                <td className="px-4 py-2 text-slate-900 dark:text-slate-100">
                  {isOwner ? (
                    <Link href={`/admin/customers/${r.customerId}`} className="hover:underline">
                      {r.name}
                    </Link>
                  ) : (
                    r.name
                  )}
                </td>
                <td className="px-4 py-2 text-slate-600 dark:text-slate-300">{r.phone}</td>
                <td className="px-4 py-2 text-slate-900 dark:text-slate-100">{r.reason}</td>
                <td className="px-4 py-2 whitespace-nowrap text-slate-600 dark:text-slate-300">{r.at ? formatKarachi(r.at) : "-"}</td>
                <td className="px-4 py-2 text-slate-600 dark:text-slate-300">{r.agentName ?? "-"}</td>
                <td className="px-4 py-2 text-slate-600 dark:text-slate-300">{r.note ?? ""}</td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-6 text-center text-slate-600 dark:text-slate-300">
                  {q ? "Nobody matches that search." : "No blacklisted numbers."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {totalPages > 1 && (
        <div className="flex items-center gap-3 text-sm text-slate-600 dark:text-slate-300">
          {page > 1 && <Link href={link(page - 1)}>← Previous</Link>}
          <span>
            Page {page} of {totalPages}
          </span>
          {page < totalPages && <Link href={link(page + 1)}>Next →</Link>}
        </div>
      )}
    </div>
  );
}
