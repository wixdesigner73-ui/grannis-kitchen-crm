"use client";

import { useActionState, useTransition } from "react";
import { runDailyAssignment, assignCustomerToAgent, unassignCustomer, bulkAssignCustomers } from "@/lib/actions/assignment";

export function RunAssignmentButton() {
  const [isPending, startTransition] = useTransition();

  return (
    <button
      type="button"
      disabled={isPending}
      onClick={() =>
        startTransition(async () => {
          const result = await runDailyAssignment();
          alert(`Assigned ${result.assigned} leads across ${result.agentsUsed} agents for ${result.date}.`);
        })
      }
      className="rounded-md bg-slate-900 dark:bg-slate-200 px-4 py-2 text-sm font-medium text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-300 disabled:opacity-60"
    >
      {isPending ? "Running…" : "Run daily assignment"}
    </button>
  );
}

type Agent = { id: string; name: string; onDuty?: boolean };

export function ReassignForm({ customerId, agents, currentAgentId }: { customerId: string; agents: Agent[]; currentAgentId: string }) {
  const [state, action, pending] = useActionState(assignCustomerToAgent, undefined);

  return (
    <form action={action} className="flex items-center gap-2">
      <input type="hidden" name="customerId" value={customerId} />
      <select name="agentId" defaultValue={currentAgentId} className="rounded-md border border-slate-300 dark:border-slate-600 px-2 py-1 text-xs bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500">
        {agents.map((a) => (
          <option className="bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100" key={a.id} value={a.id}>
            {a.name}
            {a.onDuty === false ? " (Off Duty)" : ""}
          </option>
        ))}
      </select>
      <button type="submit" disabled={pending} className="rounded-md border border-slate-300 dark:border-slate-600 px-2 py-1 text-xs hover:bg-slate-50 dark:hover:bg-slate-700">
        {pending ? "…" : "Reassign"}
      </button>
      {state?.success && <span className="text-xs text-green-600 dark:text-green-400">✓</span>}
    </form>
  );
}

export function UnassignButton({ customerId }: { customerId: string }) {
  const [, action, pending] = useActionState(unassignCustomer, undefined);

  return (
    <form action={action}>
      <input type="hidden" name="customerId" value={customerId} />
      <button type="submit" disabled={pending} className="text-xs text-red-600 dark:text-red-400 hover:underline">
        {pending ? "…" : "Unassign"}
      </button>
    </form>
  );
}

export function BulkAssignForm({ agents, candidates }: { agents: Agent[]; candidates: { id: string; name: string; phone: string }[] }) {
  const [state, action, pending] = useActionState(bulkAssignCustomers, undefined);

  return (
    <form action={action} className="space-y-3">
      <div className="max-h-64 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-3">
        {candidates.map((c) => (
          <label key={c.id} className="flex items-center gap-2 py-1 text-sm">
            <input type="checkbox" name="customerId" value={c.id} />
            <span>
              {c.name} <span className="text-slate-600 dark:text-slate-300">({c.phone})</span>
            </span>
          </label>
        ))}
        {candidates.length === 0 && <p className="text-sm text-slate-600 dark:text-slate-300">No unassigned eligible customers right now.</p>}
      </div>
      <div className="flex items-center gap-3">
        <select name="agentId" className="rounded-md border border-slate-300 dark:border-slate-600 px-3 py-2 text-sm bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500">
          {agents.map((a) => (
            <option className="bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100" key={a.id} value={a.id}>
              {a.name}
              {a.onDuty === false ? " (Off Duty)" : ""}
            </option>
          ))}
        </select>
        <button
          type="submit"
          disabled={pending}
          className="rounded-md bg-slate-900 dark:bg-slate-200 px-4 py-2 text-sm font-medium text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-300 disabled:opacity-60"
        >
          {pending ? "Assigning…" : "Assign selected"}
        </button>
        {state?.success && <span className="text-xs text-green-600 dark:text-green-400">{state.success}</span>}
        {state?.error && <span className="text-xs text-red-600 dark:text-red-400">{state.error}</span>}
      </div>
    </form>
  );
}
