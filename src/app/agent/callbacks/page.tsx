import Link from "next/link";
import { requireSession } from "@/lib/dal";
import { prisma } from "@/lib/prisma";
import { karachiDayRangeOf } from "@/lib/time";

function formatDate(value: Date) {
  return value.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}

// Due dates carry a real time-of-day (either the agent's own Follow Up
// pick, or "call time + N days" for the default recontact interval), so
// always show it — this is what "the agent gets notified at this moment"
// depends on being visible.
function formatDueDate(value: Date) {
  return value.toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default async function CallbacksPage() {
  const session = await requireSession();
  const agentId = session.user.id;
  // Callbacks have a real time of day, so "today" is the Karachi day as an exact
  // [start, end) range of moments, not a UTC-midnight date.
  const { start: todayDate, end: tomorrow } = karachiDayRangeOf(new Date());

  const [overdue, dueToday, upcoming, completed] = await Promise.all([
    prisma.callback.findMany({
      where: { agentId, completed: false, dueDate: { lt: todayDate } },
      include: { customer: true },
      orderBy: { dueDate: "asc" },
    }),
    prisma.callback.findMany({
      where: { agentId, completed: false, dueDate: { gte: todayDate, lt: tomorrow } },
      include: { customer: true },
      orderBy: { dueDate: "asc" },
    }),
    prisma.callback.findMany({
      where: { agentId, completed: false, dueDate: { gte: tomorrow } },
      include: { customer: true },
      orderBy: { dueDate: "asc" },
      take: 50,
    }),
    prisma.callback.findMany({
      where: { agentId, completed: true },
      include: { customer: true },
      orderBy: { completedAt: "desc" },
      take: 20,
    }),
  ]);

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900 dark:text-slate-100">Callbacks</h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">Scheduled follow-ups generated automatically from call outcomes.</p>
      </div>

      <Section title={`Overdue (${overdue.length})`} tone="red" items={overdue} />
      <Section title={`Due today (${dueToday.length})`} tone="amber" items={dueToday} />
      <Section title={`Upcoming (${upcoming.length})`} tone="slate" items={upcoming} />
      <Section title={`Completed (${completed.length})`} tone="green" items={completed} completedList />
    </div>
  );
}

type CallbackRow = {
  id: string;
  dueDate: Date;
  completedAt: Date | null;
  customer: { id: string; name: string; phone: string };
};

function Section({
  title,
  tone,
  items,
  completedList,
}: {
  title: string;
  tone: "red" | "amber" | "slate" | "green";
  items: CallbackRow[];
  completedList?: boolean;
}) {
  const toneClass = {
    red: "border-red-200 dark:border-red-800",
    amber: "border-amber-200 dark:border-amber-800",
    slate: "border-slate-200 dark:border-slate-700",
    green: "border-green-200 dark:border-green-800",
  }[tone];

  return (
    <div>
      <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">{title}</h2>
      <div className="mt-3 space-y-2">
        {items.map((cb) => (
          <Link
            key={cb.id}
            href={`/agent/customers/${cb.customer.id}`}
            className={`flex items-center justify-between rounded-lg border ${toneClass} bg-white dark:bg-slate-800 p-3 text-sm shadow-sm hover:bg-slate-50 dark:hover:bg-slate-700`}
          >
            <span className="font-medium text-slate-900 dark:text-slate-100">{cb.customer.name}</span>
            <span className="text-slate-600 dark:text-slate-300">{cb.customer.phone}</span>
            <span className="text-slate-600 dark:text-slate-300">
              {completedList ? `Completed ${cb.completedAt ? formatDate(cb.completedAt) : ""}` : formatDueDate(cb.dueDate)}
            </span>
          </Link>
        ))}
        {items.length === 0 && <p className="text-sm text-slate-600 dark:text-slate-300">Nothing here.</p>}
      </div>
    </div>
  );
}
