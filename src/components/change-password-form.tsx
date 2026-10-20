"use client";

import { useActionState, useId } from "react";
import { changeOwnPassword } from "@/lib/actions/account";

const inputClass =
  "mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-500 focus:outline-2 focus:outline-offset-1 focus:outline-slate-500 dark:border-slate-600 dark:bg-slate-700 dark:text-slate-100 dark:focus:border-slate-400 dark:focus:outline-slate-400";

export function ChangePasswordForm() {
  const [state, action, pending] = useActionState(changeOwnPassword, undefined);
  const formId = useId();

  return (
    <form action={action} className="max-w-md space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-700 dark:bg-slate-800">
      <div>
        <label htmlFor={`${formId}-current`} className="block text-xs font-medium text-slate-600 dark:text-slate-300">
          Current password
        </label>
        <input id={`${formId}-current`} name="currentPassword" type="password" required autoComplete="current-password" className={inputClass} />
      </div>
      <div>
        <label htmlFor={`${formId}-new`} className="block text-xs font-medium text-slate-600 dark:text-slate-300">
          New password
        </label>
        <input id={`${formId}-new`} name="newPassword" type="password" required minLength={10} autoComplete="new-password" className={inputClass} />
        <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">At least 10 characters, with a letter and a number.</p>
      </div>
      <div>
        <label htmlFor={`${formId}-confirm`} className="block text-xs font-medium text-slate-600 dark:text-slate-300">
          Repeat the new password
        </label>
        <input id={`${formId}-confirm`} name="confirmPassword" type="password" required minLength={10} autoComplete="new-password" className={inputClass} />
      </div>
      {state?.error && <p className="text-sm text-red-600 dark:text-red-400">{state.error}</p>}
      <button
        type="submit"
        disabled={pending}
        className="rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-60 dark:bg-slate-200 dark:text-slate-900 dark:hover:bg-slate-300"
      >
        {pending ? "Saving…" : "Change password"}
      </button>
    </form>
  );
}
