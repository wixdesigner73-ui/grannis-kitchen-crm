import Link from "next/link";
import { ThemedSelect } from "@/components/themed-select";
import type { DateRangeKey } from "@/lib/date-range";

export const PERIOD_OPTIONS: { value: DateRangeKey; label: string }[] = [
  { value: "today", label: "Today" },
  { value: "yesterday", label: "Yesterday" },
  { value: "7d", label: "Last 7 days" },
  { value: "month", label: "This month" },
  { value: "lastMonth", label: "Last month" },
  { value: "all", label: "Overall to date" },
  { value: "custom", label: "Custom dates" },
];

export const PERIOD_KEYS: readonly DateRangeKey[] = PERIOD_OPTIONS.map((o) => o.value);

// The period filter of the dashboard: a plain GET form, so a period can be bookmarked and shared.
export function DashboardPeriodForm({ range, from, to, action }: { range: DateRangeKey; from?: string; to?: string; action: string }) {
  const input = "mt-1 rounded-md border border-slate-300 dark:border-slate-600 px-3 py-2 text-sm bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100";
  return (
    <form className="flex flex-wrap items-end gap-3" action={action}>
      <div>
        <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">Period</label>
        <ThemedSelect name="range" defaultValue={range} placeholder="Today" options={PERIOD_OPTIONS} className="mt-1 w-44" />
      </div>
      <div>
        <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">From (custom dates)</label>
        <input type="date" name="from" defaultValue={from} className={input} />
      </div>
      <div>
        <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">To (custom dates)</label>
        <input type="date" name="to" defaultValue={to} className={input} />
      </div>
      <button type="submit" className="rounded-md border border-slate-300 dark:border-slate-600 px-3 py-2 text-sm hover:bg-slate-50 dark:hover:bg-slate-700">
        Show
      </button>
      {range !== "today" && (
        <Link href={action} className="text-sm text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100">
          Reset
        </Link>
      )}
    </form>
  );
}
