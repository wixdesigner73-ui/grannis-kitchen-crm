import Link from "next/link";
import { getDailyKpis, getCustomerHealth } from "@/lib/dashboard-metrics";
import { requirePermission } from "@/lib/dal";
import { can } from "@/lib/permissions";

function formatMoney(value: number) {
  return `Rs. ${value.toLocaleString("en-PK", { maximumFractionDigits: 0 })}`;
}

// The home of the admin area. The Owner sees the dashboard; a Manager (who may not
// open the existing screens yet) sees a short welcome. This page must never refuse
// anyone who may enter the area: it is where everyone who is refused elsewhere lands.
export default async function AdminHomePage() {
  const session = await requirePermission("admin.area");
  if (!can(session.user.effectiveRole, "legacyAdmin.area")) {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-semibold text-slate-900 dark:text-slate-100">Welcome, {session.user.name ?? "Manager"}</h1>
        <p className="max-w-xl text-sm text-slate-600 dark:text-slate-300">
          Your tools (report uploads, the Stop list, duty hours and more) will appear here as they are added. For now you can
          manage agents and WhatsApp operators under <strong>Users</strong>.
        </p>
      </div>
    );
  }
  return <AdminDashboard />;
}

async function AdminDashboard() {
  // Sequential, not Promise.all: the local dev Postgres enforces a hard
  // connection_limit=10 server-side, and each of these already fans out
  // several queries internally.
  const kpis = await getDailyKpis();
  const health = await getCustomerHealth();

  // Cards with an href drill into the Call Activity browser filtered to
  // match the stat — e.g. clicking "No Answer today" shows exactly those
  // call records, pre-filtered to today's date and that outcome.
  const kpiCards: { label: string; value: string; href?: string; highlight?: boolean }[] = [
    { label: "Assigned today", value: String(kpis.assigned) },
    { label: "Attempted today", value: String(kpis.attempted), href: "/admin/reports/calls?range=today" },
    { label: "Connected today", value: String(kpis.connected) },
    {
      label: "No Answer today",
      value: String(kpis.noAnswer),
      href: "/admin/reports/calls?range=today&outcome=NO_ANSWER",
      highlight: true,
    },
    { label: "Orders today", value: String(kpis.orders), href: "/admin/reports/calls?range=today&outcome=ORDERED" },
    { label: "Conversion rate", value: `${kpis.conversionRate}%` },
    { label: "Revenue today", value: formatMoney(kpis.revenue) },
    { label: "Average order value", value: formatMoney(kpis.averageOrderValue) },
    { label: "Callbacks due today", value: String(kpis.callbacksDue) },
    { label: "Overdue callbacks", value: String(kpis.callbacksOverdue) },
  ];

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900 dark:text-slate-100">Admin Dashboard</h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">Today&apos;s call center performance at a glance.</p>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3 lg:grid-cols-4">
        {kpiCards.map((card) => {
          const body = (
            <>
              <p className="text-sm text-slate-600 dark:text-slate-300">{card.label}</p>
              <p className="mt-2 text-2xl font-semibold text-slate-900 dark:text-slate-100">{card.value}</p>
            </>
          );
          const className = `rounded-xl border p-5 shadow-sm ${
            card.highlight
              ? "border-amber-300 bg-amber-50 dark:border-amber-700 dark:bg-amber-950"
              : "border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
          } ${card.href ? "transition hover:shadow-md hover:border-slate-300 dark:hover:border-slate-500" : ""}`;

          return card.href ? (
            <Link key={card.label} href={card.href} className={className}>
              {body}
            </Link>
          ) : (
            <div key={card.label} className={className}>
              {body}
            </div>
          );
        })}
      </div>

      <div>
        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Customer health</h2>
        <div className="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-4">
          {health.segments.map((s) => (
            <div key={s.segment} className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-4 shadow-sm">
              <p className="text-xs text-slate-600 dark:text-slate-300">{s.segment}</p>
              <p className="mt-1 text-xl font-semibold text-slate-900 dark:text-slate-100">{s.count}</p>
            </div>
          ))}
          <div className="rounded-xl border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950 p-4 shadow-sm">
            <p className="text-xs text-red-600 dark:text-red-400">Blacklisted</p>
            <p className="mt-1 text-xl font-semibold text-red-700 dark:text-red-300">{health.blacklisted}</p>
          </div>
        </div>
      </div>
    </div>
  );
}
