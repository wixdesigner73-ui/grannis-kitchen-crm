"use client";

import { useTransition } from "react";
import { toggleAgentDuty } from "@/lib/actions/agents";

// "On duty today" is how to take someone off for the day: their open numbers stay with them, and the daily run skips them until they are
// put back on duty. (Deactivating is for people who have left: it removes their numbers.)
export function ToggleAgentDutyButton({ agentId, onDuty }: { agentId: string; onDuty: boolean }) {
  const [isPending, startTransition] = useTransition();

  return (
    <button
      type="button"
      role="switch"
      aria-checked={onDuty}
      disabled={isPending}
      title={onDuty ? "On duty: gets new numbers from the daily run. Click to take off for today." : "Off duty: gets no new numbers. Click to put back on duty."}
      onClick={() => startTransition(() => toggleAgentDuty(agentId))}
      className={`inline-flex items-center gap-2 rounded-md border px-2 py-1 text-xs disabled:opacity-60 ${
        onDuty
          ? "border-green-300 text-green-700 hover:bg-green-50 dark:border-green-700 dark:text-green-400 dark:hover:bg-green-950"
          : "border-slate-300 text-slate-600 hover:bg-slate-50 dark:border-slate-600 dark:text-slate-300 dark:hover:bg-slate-700"
      }`}
    >
      <span aria-hidden className={`inline-block h-3 w-6 rounded-full ${onDuty ? "bg-green-500" : "bg-slate-300 dark:bg-slate-600"}`}>
        <span className={`block h-3 w-3 rounded-full bg-white shadow transition-transform ${onDuty ? "translate-x-3" : ""}`} />
      </span>
      {isPending ? "…" : onDuty ? "On duty today" : "Off duty today"}
    </button>
  );
}
