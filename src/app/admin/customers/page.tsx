import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { ThemedSelect } from "@/components/themed-select";
import { requirePermission } from "@/lib/dal";

const PAGE_SIZE = 25;

function formatMoney(value: unknown) {
  return `Rs. ${Number(value).toLocaleString("en-PK", { maximumFractionDigits: 0 })}`;
}

function formatDate(value: Date | null) {
  if (!value) return "—";
  return value.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}

export default async function CustomersPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; status?: string; page?: string }>;
}) {
  await requirePermission("legacyAdmin.area"); // Owner only until T4b
  const { q, status, page: pageParam } = await searchParams;
  const page = Math.max(1, Number(pageParam) || 1);

  const where = {
    ...(q
      ? {
          OR: [
            { name: { contains: q, mode: "insensitive" as const } },
            { phone: { contains: q } },
            { city: { contains: q, mode: "insensitive" as const } },
          ],
        }
      : {}),
    ...(status ? { currentStatusKey: status } : {}),
  };

  const [customers, total, statusRules] = await Promise.all([
    prisma.customer.findMany({
      where,
      orderBy: [{ priorityScore: "desc" }, { lifetimeValue: "desc" }],
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      include: { currentStatus: true, assignedAgent: true },
    }),
    prisma.customer.count({ where }),
    prisma.statusRule.findMany({ orderBy: { sortOrder: "asc" } }),
  ]);

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div>
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold text-slate-900 dark:text-slate-100">Customers</h1>
        <div className="flex items-center gap-4">
          <p className="text-sm text-slate-600 dark:text-slate-300">{total} total</p>
          <Link
            href="/admin/customers/import"
            className="rounded-md border border-slate-300 dark:border-slate-600 px-3 py-1.5 text-sm hover:bg-slate-50 dark:hover:bg-slate-700"
          >
            Import CSV
          </Link>
        </div>
      </div>

      <form className="mt-4 flex flex-wrap items-center gap-2" action="/admin/customers">
        <input
          type="text"
          name="q"
          defaultValue={q}
          placeholder="Search by name, phone or city…"
          className="w-full max-w-sm rounded-md border border-slate-300 dark:border-slate-600 px-3 py-2 text-sm focus:border-slate-500 dark:focus:border-slate-400 focus:outline-2 focus:outline-offset-1 focus:outline-slate-500 dark:focus:outline-slate-400 bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
        />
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
        {(q || status) && (
          <Link href="/admin/customers" className="text-sm text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100">
            Clear
          </Link>
        )}
      </form>

      <div className="mt-4 overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 shadow-sm">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300">
            <tr>
              <th className="px-4 py-2 font-medium">Name</th>
              <th className="px-4 py-2 font-medium">Phone</th>
              <th className="px-4 py-2 font-medium">City</th>
              <th className="px-4 py-2 font-medium">Status</th>
              <th className="px-4 py-2 font-medium">Segment</th>
              <th className="px-4 py-2 font-medium">Priority</th>
              <th className="px-4 py-2 font-medium">Agent</th>
              <th className="px-4 py-2 font-medium">Orders</th>
              <th className="px-4 py-2 font-medium">Lifetime value</th>
              <th className="px-4 py-2 font-medium">Last order</th>
            </tr>
          </thead>
          <tbody>
            {customers.map((customer) => (
              <tr key={customer.id} className="border-b border-slate-100 dark:border-slate-800 last:border-0 hover:bg-slate-50 dark:hover:bg-slate-700">
                <td className="px-4 py-2">
                  <Link href={`/admin/customers/${customer.id}`} className="font-medium text-slate-900 dark:text-slate-100 hover:underline">
                    {customer.name}
                  </Link>
                </td>
                <td className="px-4 py-2 text-slate-600 dark:text-slate-300">{customer.phone}</td>
                <td className="px-4 py-2 text-slate-600 dark:text-slate-300">{customer.city}</td>
                <td className="px-4 py-2 text-slate-600 dark:text-slate-300">{customer.currentStatus.label}</td>
                <td className="px-4 py-2 text-slate-600 dark:text-slate-300">{customer.segment ?? "—"}</td>
                <td className="px-4 py-2 text-slate-600 dark:text-slate-300">{customer.priorityScore ?? "—"}</td>
                <td className="px-4 py-2 text-slate-600 dark:text-slate-300">{customer.assignedAgent?.name ?? "Unassigned"}</td>
                <td className="px-4 py-2 text-slate-600 dark:text-slate-300">{customer.totalOrders}</td>
                <td className="px-4 py-2 text-slate-600 dark:text-slate-300">{formatMoney(customer.lifetimeValue)}</td>
                <td className="px-4 py-2 text-slate-600 dark:text-slate-300">{formatDate(customer.lastOrderDate)}</td>
              </tr>
            ))}
            {customers.length === 0 && (
              <tr>
                <td colSpan={10} className="px-4 py-8 text-center text-slate-600 dark:text-slate-300">
                  No customers match this search.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {totalPages > 1 && (
        <div className="mt-4 flex items-center justify-between text-sm text-slate-600 dark:text-slate-300">
          <span>
            Page {page} of {totalPages}
          </span>
          <div className="flex gap-2">
            {page > 1 && (
              <Link
                href={`/admin/customers?${new URLSearchParams({ ...(q ? { q } : {}), ...(status ? { status } : {}), page: String(page - 1) })}`}
                className="rounded-md border border-slate-300 dark:border-slate-600 px-3 py-1 hover:bg-slate-50 dark:hover:bg-slate-700"
              >
                Previous
              </Link>
            )}
            {page < totalPages && (
              <Link
                href={`/admin/customers?${new URLSearchParams({ ...(q ? { q } : {}), ...(status ? { status } : {}), page: String(page + 1) })}`}
                className="rounded-md border border-slate-300 dark:border-slate-600 px-3 py-1 hover:bg-slate-50 dark:hover:bg-slate-700"
              >
                Next
              </Link>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
