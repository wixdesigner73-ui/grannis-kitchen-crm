"use client";

import { useActionState, useRef } from "react";
import { addCustomerNote } from "@/lib/actions/calls";

export function NoteForm({ customerId }: { customerId: string }) {
  const [state, action, pending] = useActionState(addCustomerNote, undefined);
  const formRef = useRef<HTMLFormElement>(null);

  return (
    <form
      ref={formRef}
      action={async (formData) => {
        await action(formData);
        formRef.current?.reset();
      }}
      className="flex items-start gap-2"
    >
      <input type="hidden" name="customerId" value={customerId} />
      <textarea
        name="body"
        rows={2}
        placeholder="Add a note…"
        required
        className="flex-1 rounded-md border border-slate-300 dark:border-slate-600 px-3 py-2 text-sm focus:border-slate-500 dark:focus:border-slate-400 focus:outline-2 focus:outline-offset-1 focus:outline-slate-500 dark:focus:outline-slate-400 bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
      />
      <button
        type="submit"
        disabled={pending}
        className="rounded-md bg-slate-900 dark:bg-slate-200 px-3 py-2 text-sm font-medium text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-300 disabled:opacity-60"
      >
        {pending ? "Saving…" : "Add"}
      </button>
      {state?.error && <p className="text-xs text-red-600 dark:text-red-400">{state.error}</p>}
    </form>
  );
}
