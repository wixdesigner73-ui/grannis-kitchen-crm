"use client";

import { useActionState } from "react";
import { turnOffCarryForwardAction, turnOnCarryForwardAction } from "@/lib/actions/carry";

export function TurnOnCarryForward({ previewHash, returned }: { previewHash: string; returned: number }) {
  const [state, action, pending] = useActionState(turnOnCarryForwardAction, undefined);
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="previewHash" value={previewHash} />
      <button
        type="submit"
        disabled={pending}
        className="rounded-md bg-slate-900 dark:bg-slate-200 px-4 py-2 text-sm font-medium text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-300 disabled:opacity-60"
      >
        {pending ? "Turning on…" : `Turn on carry forward (${returned} numbers go back to the pool)`}
      </button>
      {state?.error && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-400">
          {state.error}
        </p>
      )}
    </form>
  );
}

export function TurnOffCarryForward() {
  const [state, action, pending] = useActionState(turnOffCarryForwardAction, undefined);
  return (
    <form action={action} className="space-y-2">
      <button
        type="submit"
        disabled={pending}
        className="rounded-md border border-slate-300 dark:border-slate-600 px-3 py-2 text-sm hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-60"
      >
        {pending ? "Turning off…" : "Turn carry forward off"}
      </button>
      {state?.error && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-400">
          {state.error}
        </p>
      )}
    </form>
  );
}
