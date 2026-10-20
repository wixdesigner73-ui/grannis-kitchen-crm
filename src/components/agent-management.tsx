"use client";

import { useActionState, useId, useState } from "react";
import { createAgent, deleteAgent } from "@/lib/actions/agents";
import { resetUserPassword } from "@/lib/actions/account";

export function AddAgentForm() {
  const [state, action, pending] = useActionState(createAgent, undefined);
  const formId = useId();

  return (
    <form action={action} className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-700 dark:bg-slate-800 sm:grid-cols-4">
      <div>
        <label htmlFor={`${formId}-name`} className="block text-xs font-medium text-slate-600 dark:text-slate-300">
          Name
        </label>
        <input
          id={`${formId}-name`}
          name="name"
          required
          className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-500 focus:outline-2 focus:outline-offset-1 focus:outline-slate-500 dark:border-slate-600 dark:bg-slate-700 dark:text-slate-100 dark:focus:border-slate-400 dark:focus:outline-slate-400"
        />
      </div>
      <div>
        <label htmlFor={`${formId}-email`} className="block text-xs font-medium text-slate-600 dark:text-slate-300">
          Email
        </label>
        <input
          id={`${formId}-email`}
          name="email"
          type="email"
          required
          className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-500 focus:outline-2 focus:outline-offset-1 focus:outline-slate-500 dark:border-slate-600 dark:bg-slate-700 dark:text-slate-100 dark:focus:border-slate-400 dark:focus:outline-slate-400"
        />
      </div>
      <div>
        <label htmlFor={`${formId}-password`} className="block text-xs font-medium text-slate-600 dark:text-slate-300">
          Password
        </label>
        <input
          id={`${formId}-password`}
          name="password"
          type="password"
          required
          minLength={10}
          className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-500 focus:outline-2 focus:outline-offset-1 focus:outline-slate-500 dark:border-slate-600 dark:bg-slate-700 dark:text-slate-100 dark:focus:border-slate-400 dark:focus:outline-slate-400"
        />
      </div>
      <div className="flex items-end">
        <button
          type="submit"
          disabled={pending}
          className="w-full rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-60 dark:bg-slate-200 dark:text-slate-900 dark:hover:bg-slate-300"
        >
          {pending ? "Adding…" : "Add agent"}
        </button>
      </div>
      {state?.error && <p className="text-sm text-red-600 dark:text-red-400 sm:col-span-4">{state.error}</p>}
      {state?.success && <p className="text-sm text-green-600 dark:text-green-400 sm:col-span-4">{state.success}</p>}
    </form>
  );
}

// The Owner sets a temporary password for a user; they must change it at the next sign-in.
export function ResetPasswordButton({ userId, userName }: { userId: string; userName: string }) {
  const [state, action, pending] = useActionState(resetUserPassword, undefined);
  const [open, setOpen] = useState(false);
  const formId = useId();

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="text-xs text-slate-600 hover:underline dark:text-slate-300">
        Reset password
      </button>
    );
  }

  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="userId" value={userId} />
      <label htmlFor={`${formId}-temp`} className="text-xs text-slate-600 dark:text-slate-300">
        Temporary password for {userName}
      </label>
      <input
        id={`${formId}-temp`}
        name="temporaryPassword"
        type="text"
        required
        minLength={10}
        autoComplete="off"
        className="w-44 rounded-md border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900 dark:border-slate-600 dark:bg-slate-700 dark:text-slate-100"
      />
      <button type="submit" disabled={pending} className="text-xs font-medium text-slate-900 hover:underline dark:text-slate-100">
        {pending ? "…" : "Set"}
      </button>
      <button type="button" onClick={() => setOpen(false)} className="text-xs text-slate-600 hover:underline dark:text-slate-300">
        Close
      </button>
      {state?.error && <span className="text-xs text-red-600 dark:text-red-400">{state.error}</span>}
      {state?.success && <span className="text-xs text-green-600 dark:text-green-400">{state.success}</span>}
    </form>
  );
}

export function DeleteAgentButton({ agentId, agentName }: { agentId: string; agentName: string }) {
  const [state, action, pending] = useActionState(deleteAgent, undefined);
  const [confirming, setConfirming] = useState(false);

  if (state?.error) {
    return <p className="text-xs text-red-600 dark:text-red-400">{state.error}</p>;
  }

  if (!confirming) {
    return (
      <button
        type="button"
        onClick={() => setConfirming(true)}
        className="text-xs text-red-600 hover:underline dark:text-red-400"
      >
        Remove
      </button>
    );
  }

  return (
    <form action={action} className="flex items-center gap-2">
      <input type="hidden" name="agentId" value={agentId} />
      <span className="text-xs text-slate-600 dark:text-slate-300">Remove {agentName}?</span>
      <button type="submit" disabled={pending} className="text-xs font-medium text-red-600 hover:underline dark:text-red-400">
        {pending ? "…" : "Confirm"}
      </button>
      <button type="button" onClick={() => setConfirming(false)} className="text-xs text-slate-600 hover:underline dark:text-slate-300">
        Cancel
      </button>
    </form>
  );
}
