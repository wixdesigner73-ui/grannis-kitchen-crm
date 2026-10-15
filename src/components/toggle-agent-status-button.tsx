"use client";

import { useTransition } from "react";
import { toggleAgentStatus } from "@/lib/actions/agents";

export function ToggleAgentStatusButton({ agentId, status }: { agentId: string; status: string }) {
  const [isPending, startTransition] = useTransition();

  return (
    <button
      type="button"
      disabled={isPending}
      onClick={() => startTransition(() => toggleAgentStatus(agentId))}
      className="rounded-md border border-slate-300 dark:border-slate-600 px-2 py-1 text-xs hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-60"
    >
      {isPending ? "…" : status === "ACTIVE" ? "Deactivate" : "Activate"}
    </button>
  );
}
