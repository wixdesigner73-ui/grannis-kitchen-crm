"use client";

import { useState, useTransition } from "react";
import { runDailyAssignment } from "@/lib/actions/assignment";
import { topUpAction } from "@/lib/actions/manual-assign";

const primary = "rounded-md bg-slate-900 dark:bg-slate-200 px-4 py-2 text-sm font-medium text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-300 disabled:opacity-60";
const small = "rounded-md border border-slate-300 dark:border-slate-600 px-2 py-1 text-xs hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-60";

// Runs the daily assignment (Owner and Manager). Pressing it again only tops up whoever is missing numbers.
export function RunAssignmentButton({ label = "Run daily assignment" }: { label?: string }) {
  const [isPending, startTransition] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  return (
    <div className="flex flex-col items-end gap-1">
      <button
        type="button"
        disabled={isPending}
        onClick={() =>
          startTransition(async () => {
            const result = await runDailyAssignment();
            setMessage(`Assigned ${result.assigned} numbers across ${result.agentsUsed} agents for ${result.date}.`);
          })
        }
        className={primary}
      >
        {isPending ? "Running…" : label}
      </button>
      {message && <span role="status" className="text-xs text-green-700 dark:text-green-400">{message}</span>}
    </div>
  );
}

// The daily run for ONE agent: fills only what is missing for that agent.
export function TopUpButton({ agentId, agentName, className }: { agentId: string; agentName: string; className?: string }) {
  const [isPending, startTransition] = useTransition();
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button
        type="button"
        disabled={isPending}
        aria-label={`Top up ${agentName} now`}
        onClick={() =>
          startTransition(async () => {
            const r = await topUpAction(agentId);
            setMessage(r?.error ? { ok: false, text: r.error } : { ok: true, text: r?.success ?? "Done." });
          })
        }
        className={className ?? small}
      >
        {isPending ? "…" : "Top up now"}
      </button>
      {message && <span role="status" className={`text-xs ${message.ok ? "text-green-700 dark:text-green-400" : "text-red-700 dark:text-red-400"}`}>{message.text}</span>}
    </span>
  );
}
