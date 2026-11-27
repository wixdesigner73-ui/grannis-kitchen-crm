"use client";

import { useActionState } from "react";
import { addAgentHoliday, removeAgentHoliday, type HolidayState } from "@/lib/actions/agent-holidays";

const field = "rounded-md border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-700 px-3 py-2 text-sm text-slate-900 dark:text-slate-100";
const labelCls = "block text-xs font-medium text-slate-600 dark:text-slate-300";

function Message({ state }: { state: HolidayState }) {
  if (!state) return null;
  return state.error ? (
    <p role="alert" className="text-sm text-red-600 dark:text-red-400">{state.error}</p>
  ) : (
    <p role="status" className="text-sm text-green-700 dark:text-green-400">{state.success}</p>
  );
}

export function AddHolidayForm() {
  const [state, action, pending] = useActionState(addAgentHoliday, undefined);
  return (
    <form action={action} className="space-y-2">
      <div className="flex flex-wrap items-end gap-3">
        <label className={labelCls}>
          Date
          <input type="date" name="date" required className={`${field} mt-1 block`} />
        </label>
        <label className={labelCls}>
          Name (for example Eid holiday)
          <input name="label" required maxLength={100} className={`${field} mt-1 block w-64`} />
        </label>
        <button type="submit" disabled={pending} className="rounded-md bg-slate-900 dark:bg-slate-200 px-4 py-2 text-sm font-medium text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-300 disabled:opacity-60">
          {pending ? "Adding…" : "Add holiday"}
        </button>
      </div>
      <Message state={state} />
    </form>
  );
}

export function RemoveHolidayForm({ id, name }: { id: string; name: string }) {
  const [state, action, pending] = useActionState(removeAgentHoliday, undefined);
  return (
    <form action={action} className="flex items-center gap-2">
      <input type="hidden" name="id" value={id} />
      <button type="submit" disabled={pending} aria-label={`Remove ${name}`} className="text-xs text-slate-600 dark:text-slate-300 hover:underline">
        {pending ? "…" : "Remove"}
      </button>
      {state?.error && <span className="text-xs text-red-600 dark:text-red-400">{state.error}</span>}
    </form>
  );
}
