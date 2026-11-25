"use client";

import { useActionState, useId } from "react";
import { createUser, setUserStatus } from "@/lib/actions/users";
import { TopUpButton } from "@/components/assignment-controls";

const inputClass =
  "mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-500 focus:outline-2 focus:outline-offset-1 focus:outline-slate-500 dark:border-slate-600 dark:bg-slate-700 dark:text-slate-100 dark:focus:border-slate-400 dark:focus:outline-slate-400";

export function AddUserForm({ roles }: { roles: { value: string; label: string }[] }) {
  const [state, action, pending] = useActionState(createUser, undefined);
  const formId = useId();

  return (
    <form action={action} className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-700 dark:bg-slate-800 sm:grid-cols-5">
      <div>
        <label htmlFor={`${formId}-name`} className="block text-xs font-medium text-slate-600 dark:text-slate-300">
          Name
        </label>
        <input id={`${formId}-name`} name="name" required className={inputClass} />
      </div>
      <div>
        <label htmlFor={`${formId}-email`} className="block text-xs font-medium text-slate-600 dark:text-slate-300">
          Email
        </label>
        <input id={`${formId}-email`} name="email" type="email" required className={inputClass} />
      </div>
      <div>
        <label htmlFor={`${formId}-role`} className="block text-xs font-medium text-slate-600 dark:text-slate-300">
          Role
        </label>
        <select id={`${formId}-role`} name="role" required className={inputClass}>
          {roles.map((role) => (
            <option key={role.value} value={role.value}>
              {role.label}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label htmlFor={`${formId}-password`} className="block text-xs font-medium text-slate-600 dark:text-slate-300">
          Temporary password
        </label>
        <input id={`${formId}-password`} name="password" type="text" required minLength={10} autoComplete="off" className={inputClass} />
      </div>
      <div className="flex items-end">
        <button
          type="submit"
          disabled={pending}
          className="w-full rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-60 dark:bg-slate-200 dark:text-slate-900 dark:hover:bg-slate-300"
        >
          {pending ? "Adding…" : "Add user"}
        </button>
      </div>
      <p className="text-xs text-slate-600 dark:text-slate-300 sm:col-span-5">
        The new user must choose their own password at their first sign-in (at least 10 characters, with a letter and a number).
      </p>
      {state?.error && <p className="text-sm text-red-600 dark:text-red-400 sm:col-span-5">{state.error}</p>}
      {state?.success && <p className="text-sm text-green-600 dark:text-green-400 sm:col-span-5">{state.success}</p>}
    </form>
  );
}

// Deactivate / reactivate. Nothing is deleted; a deactivated user is signed out at once. Deactivating an AGENT also takes their open
// numbers off them (back to the pool), so it asks first and points to "On duty" for a day off. Reactivating an agent offers "Top up now".
export function UserStatusButton({ userId, status, userName, isAgent = false, openNumbers = 0 }: { userId: string; status: string; userName: string; isAgent?: boolean; openNumbers?: number }) {
  const [state, action, pending] = useActionState(setUserStatus, undefined);
  const next = status === "ACTIVE" ? "INACTIVE" : "ACTIVE";

  return (
    <form
      action={action}
      className="flex flex-wrap items-center gap-2"
      onSubmit={(e) => {
        if (next === "INACTIVE" && isAgent) {
          const ok = window.confirm(
            `Deactivate ${userName}?\n\nThey are signed out at once and removed from assignments: their ${openNumbers} open number${openNumbers === 1 ? "" : "s"} go back to the pool now, and the daily run will not give them numbers.\n\nTo take someone off for ONE DAY only, press "On duty" instead (their numbers stay with them).`
          );
          if (!ok) e.preventDefault();
        }
      }}
    >
      <input type="hidden" name="userId" value={userId} />
      <input type="hidden" name="status" value={next} />
      <button
        type="submit"
        disabled={pending}
        aria-label={`${next === "INACTIVE" ? "Deactivate" : "Reactivate"} ${userName}`}
        className="text-xs text-slate-600 hover:underline dark:text-slate-300"
      >
        {pending ? "…" : next === "INACTIVE" ? "Deactivate" : "Reactivate"}
      </button>
      {state?.error && <span className="text-xs text-red-600 dark:text-red-400">{state.error}</span>}
      {state?.success && !state.topUpAgentId && <span className="text-xs text-green-700 dark:text-green-400">{state.success}</span>}
      {state?.topUpAgentId && (
        <span className="inline-flex flex-wrap items-center gap-2 text-xs text-green-700 dark:text-green-400">
          {state.success} <TopUpButton agentId={state.topUpAgentId} agentName={userName} className="rounded-md bg-slate-900 px-2 py-1 text-xs font-medium text-white hover:bg-slate-800 dark:bg-slate-200 dark:text-slate-900" />
        </span>
      )}
    </form>
  );
}
