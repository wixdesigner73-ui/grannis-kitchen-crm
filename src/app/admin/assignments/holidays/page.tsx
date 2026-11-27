import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/dal";
import { addCalendarDays, dateKeyToDbDate, dbDateToDateKey, todayDateKey } from "@/lib/time";
import { AddHolidayForm, RemoveHolidayForm } from "@/components/agent-holiday-forms";

// Holidays on the agents' calendar (Owner and Manager). The automatic daily assignment skips these days (Sundays are off already);
// the Run now button still works on them. Everything here is audited.
export default async function AgentHolidaysPage() {
  await requirePermission("calendar.edit");
  const today = todayDateKey();
  const rows = await prisma.calendarClosure.findMany({
    where: { scope: "AGENTS", userId: null, date: { gte: dateKeyToDbDate(addCalendarDays(today, -30)) } },
    orderBy: { date: "asc" },
    select: { id: true, date: true, kind: true, label: true },
  });
  const upcoming = rows.filter((r) => dbDateToDateKey(r.date) >= today);
  const past = rows.filter((r) => dbDateToDateKey(r.date) < today).reverse();

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900 dark:text-slate-100">Agent holidays</h1>
        <p className="mt-1 max-w-3xl text-sm text-slate-600 dark:text-slate-300">
          Days when nobody calls (Sundays are off already). The <strong>automatic daily assignment</strong> skips these days and the dashboard does not ask for a run;
          the <strong>Run now</strong> button still works if you decide to. <Link href="/admin/assignments" className="underline">Back to Daily Assignments</Link>
        </p>
      </div>

      <section className="space-y-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-5 shadow-sm" aria-label="Add a holiday">
        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Add a holiday</h2>
        <AddHolidayForm />
      </section>

      <section className="space-y-3" aria-label="Upcoming holidays">
        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Upcoming ({upcoming.length})</h2>
        {upcoming.length === 0 ? (
          <p className="text-sm text-slate-600 dark:text-slate-300">No holidays entered. Only Sundays are off.</p>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-700 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 shadow-sm">
            {upcoming.map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-3 px-4 py-2 text-sm">
                <span className="text-slate-900 dark:text-slate-100">
                  <span className="font-medium">{dbDateToDateKey(r.date)}</span> · {r.label ?? "Holiday"}
                </span>
                <RemoveHolidayForm id={r.id} name={r.label ?? dbDateToDateKey(r.date)} />
              </li>
            ))}
          </ul>
        )}
      </section>

      {past.length > 0 && (
        <section className="space-y-3" aria-label="Recent holidays">
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Last 30 days</h2>
          <ul className="space-y-1 text-sm text-slate-600 dark:text-slate-300">
            {past.map((r) => (
              <li key={r.id}>
                {dbDateToDateKey(r.date)} · {r.label ?? "Holiday"}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
