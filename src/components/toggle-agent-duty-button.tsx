"use client";

import { useTransition } from "react";
import { toggleAgentDuty } from "@/lib/actions/agents";

export function ToggleAgentDutyButton({ agentId, onDuty }: { agentId: string; onDuty: boolean }) {
  const [isPending, startTransition] = useTransition();

  return (
    <button
      type="button"
      disabled={isPending}
      onClick={() => startTransition(() => toggleAgentDuty(agentId))}
      className={`rounded-md border px-2 py-1 text-xs disabled:opacity-60 ${
        onDuty
          ? "border-green-300 text-green-700 hover:bg-green-50 dark:border-green-700 dark:text-green-400 dark:hover:bg-green-950"
          : "border-slate-300 text-slate-600 hover:bg-slate-50 dark:border-slate-600 dark:text-slate-300 dark:hover:bg-slate-700"
      }`}
    >
      {isPending ? "…" : onDuty ? "On Duty" : "Off Duty"}
    </button>
  );
}
