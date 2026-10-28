"use client";

import { useActionState } from "react";
import { addStopListEntryAction, clearStopListEntryAction, fixWrongNumberAction, type StopListState } from "@/lib/actions/stop-list";

const field = "rounded-md border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-700 px-2 py-1.5 text-sm text-slate-900 dark:text-slate-100";
const save = "rounded-md bg-slate-900 dark:bg-slate-200 px-3 py-1.5 text-sm font-medium text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-300 disabled:opacity-60";
const plain = "rounded-md border border-slate-300 dark:border-slate-600 px-3 py-1.5 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-60";

function Message({ state }: { state: StopListState }) {
  if (!state) return null;
  return state.error ? <p className="mt-1 text-xs text-red-700 dark:text-red-400">{state.error}</p> : <p className="mt-1 text-xs text-green-700 dark:text-green-400">{state.success}</p>;
}

export function AddStopForm({ reasons }: { reasons: { value: string; label: string }[] }) {
  const [state, action, pending] = useActionState(addStopListEntryAction, undefined);
  return (
    <form action={action} className="space-y-2">
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-xs text-slate-600 dark:text-slate-300">
          Phone number
          <input name="phone" required placeholder="0300-1234567" className={`${field} mt-1 block w-40`} />
        </label>
        <label className="text-xs text-slate-600 dark:text-slate-300">
          Reason
          <select name="reason" defaultValue="" required className={`${field} mt-1 block`}>
            <option value="" disabled>
              Choose
            </option>
            {reasons.map((r) => (
              <option key={r.value} value={r.value}>
                {r.label}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs text-slate-600 dark:text-slate-300">
          Note
          <input name="note" required minLength={5} placeholder="Why?" className={`${field} mt-1 block w-64`} />
        </label>
        <button type="submit" disabled={pending} className={save}>
          {pending ? "Adding…" : "Add to the Stop list"}
        </button>
      </div>
      <Message state={state} />
    </form>
  );
}

export function ClearStopForm({ id }: { id: string }) {
  const [state, action, pending] = useActionState(clearStopListEntryAction, undefined);
  return (
    <form action={action}>
      <input type="hidden" name="id" value={id} />
      <div className="flex items-center gap-2">
        <input name="note" required minLength={5} placeholder="Why can they be contacted again?" aria-label="Note for clearing this entry" className={`${field} w-56`} />
        <button type="submit" disabled={pending} className={plain}>
          {pending ? "Clearing…" : "Clear"}
        </button>
      </div>
      <Message state={state} />
    </form>
  );
}

export function FixNumberForm({ customerId }: { customerId: string }) {
  const [state, action, pending] = useActionState(fixWrongNumberAction, undefined);
  return (
    <form action={action}>
      <input type="hidden" name="customerId" value={customerId} />
      <div className="flex items-center gap-2">
        <input name="phone" required placeholder="Correct number" aria-label="Correct phone number" className={`${field} w-36`} />
        <button type="submit" disabled={pending} className={plain}>
          {pending ? "Saving…" : "Correct the number"}
        </button>
      </div>
      <Message state={state} />
    </form>
  );
}
