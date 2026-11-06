"use client";

import { useActionState } from "react";
import { addTeamDispositionsAction } from "@/lib/actions/disposition-rules";

export function AddTeamDispositionsForm({ hash, count }: { hash: string; count: number }) {
  const [state, action, pending] = useActionState(addTeamDispositionsAction, undefined);
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="previewHash" value={hash} />
      <button
        type="submit"
        disabled={pending || count === 0}
        className="rounded-md bg-slate-900 dark:bg-slate-200 px-4 py-2 text-sm font-medium text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-300 disabled:opacity-60"
      >
        {pending ? "Adding…" : count === 0 ? "Already added" : `Add the ${count} new disposition${count === 1 ? "" : "s"}`}
      </button>
      {state?.error && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-400">
          {state.error}
        </p>
      )}
      {state?.success && (
        <p role="status" className="text-sm text-green-800 dark:text-green-300">
          {state.success}
        </p>
      )}
    </form>
  );
}
