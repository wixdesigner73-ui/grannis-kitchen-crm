"use client";

import { useActionState, useState, useTransition } from "react";
import { updateStatusRule, updateDailyLeadTarget, updateSegmentThresholds } from "@/lib/actions/settings";
import { recalculateAllScores } from "@/lib/actions/scoring";
import { DEFAULT_SEGMENT_THRESHOLDS } from "@/lib/scoring";

export function StatusRuleRow({
  statusKey,
  label,
  recontactDays,
  isCallingEligible,
  isBlacklist,
}: {
  statusKey: string;
  label: string;
  recontactDays: number | null;
  isCallingEligible: boolean;
  isBlacklist: boolean;
}) {
  const [state, action, pending] = useActionState(updateStatusRule, undefined);

  return (
    <form
      action={action}
      className="grid grid-cols-[1.5fr_1fr_1fr_1fr_1.5fr] items-center gap-2 border-b border-slate-100 dark:border-slate-800 px-4 py-2 last:border-0"
    >
      <input type="hidden" name="key" value={statusKey} />
      <span className="text-slate-900 dark:text-slate-100">{label}</span>
      <input
        type="number"
        name="recontactDays"
        min={0}
        defaultValue={recontactDays ?? ""}
        placeholder="—"
        className="w-20 rounded-md border border-slate-300 dark:border-slate-600 px-2 py-1 text-sm bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
      />
      <input type="checkbox" name="isCallingEligible" defaultChecked={isCallingEligible} className="justify-self-start bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500" />
      <input type="checkbox" name="isBlacklist" defaultChecked={isBlacklist} className="justify-self-start bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500" />
      <div>
        <button
          type="submit"
          disabled={pending}
          className="rounded-md border border-slate-300 dark:border-slate-600 px-3 py-1 text-xs hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-60"
        >
          {pending ? "Saving…" : "Save"}
        </button>
        {state?.success && <span className="ml-2 text-xs text-green-600 dark:text-green-400">Saved</span>}
        {state?.error && <span className="ml-2 text-xs text-red-600 dark:text-red-400">{state.error}</span>}
      </div>
    </form>
  );
}

export function DailyLeadTargetForm({ value }: { value: number }) {
  const [state, action, pending] = useActionState(updateDailyLeadTarget, undefined);

  return (
    <form action={action} className="flex items-center gap-3">
      <input
        type="number"
        name="value"
        min={1}
        defaultValue={value}
        className="w-28 rounded-md border border-slate-300 dark:border-slate-600 px-3 py-2 text-lg font-semibold bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
      />
      <button
        type="submit"
        disabled={pending}
        className="rounded-md bg-slate-900 dark:bg-slate-200 px-3 py-2 text-sm font-medium text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-300 disabled:opacity-60"
      >
        {pending ? "Saving…" : "Save"}
      </button>
      {state?.success && <span className="text-xs text-green-600 dark:text-green-400">Saved</span>}
    </form>
  );
}

const THRESHOLD_LABELS: Record<keyof typeof DEFAULT_SEGMENT_THRESHOLDS, string> = {
  vipMinOrders: "VIP: min orders",
  vipMinLifetimeValue: "VIP: min lifetime value (Rs.)",
  loyalMinOrders: "Loyal: min orders",
  regularMinOrders: "Regular: min orders",
  developingMinOrders: "Developing: min orders",
  dormantMinDays: "Dormant: days since last order",
  lostMinDays: "Lost: days since last order",
  atRiskBufferDays: "At Risk: days overdue past reorder cycle",
};

export function SegmentThresholdsForm({ thresholds }: { thresholds: typeof DEFAULT_SEGMENT_THRESHOLDS }) {
  const [state, action, pending] = useActionState(updateSegmentThresholds, undefined);

  return (
    <form action={action} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      {(Object.keys(DEFAULT_SEGMENT_THRESHOLDS) as (keyof typeof DEFAULT_SEGMENT_THRESHOLDS)[]).map((field) => (
        <div key={field}>
          <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">{THRESHOLD_LABELS[field]}</label>
          <input
            type="number"
            name={field}
            defaultValue={thresholds[field]}
            className="mt-1 w-full rounded-md border border-slate-300 dark:border-slate-600 px-3 py-2 text-sm bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
          />
        </div>
      ))}
      <div className="sm:col-span-2">
        <button
          type="submit"
          disabled={pending}
          className="rounded-md bg-slate-900 dark:bg-slate-200 px-4 py-2 text-sm font-medium text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-300 disabled:opacity-60"
        >
          {pending ? "Saving…" : "Save thresholds"}
        </button>
        {state?.success && <p className="mt-2 text-xs text-green-600 dark:text-green-400">{state.success}</p>}
      </div>
    </form>
  );
}

export function RecalculateScoresButton() {
  const [isPending, startTransition] = useTransition();
  const [result, setResult] = useState<number | null>(null);

  return (
    <div>
      <button
        type="button"
        disabled={isPending}
        onClick={() => startTransition(async () => setResult(await recalculateAllScores()))}
        className="rounded-md border border-slate-300 dark:border-slate-600 px-4 py-2 text-sm font-medium hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-60"
      >
        {isPending ? "Recalculating…" : "Recalculate all scores"}
      </button>
      {result !== null && <span className="ml-3 text-xs text-slate-600 dark:text-slate-300">Updated {result} customers.</span>}
    </div>
  );
}
