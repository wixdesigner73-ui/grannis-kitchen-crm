"use client";

import { useActionState } from "react";
import { confirmCallAgent } from "@/lib/actions/call-agents";

const field = "rounded-md border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-700 px-2 py-1.5 text-sm text-slate-900 dark:text-slate-100";
const save = "rounded-md bg-slate-900 dark:bg-slate-200 px-3 py-1.5 text-sm font-medium text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-300 disabled:opacity-60";

export function CallAgentForm({ aliasKey, kind, userId, users }: { aliasKey: string; kind: string; userId: string | null; users: { id: string; name: string }[] }) {
  const [state, action, pending] = useActionState(confirmCallAgent, undefined);
  return (
    <form action={action}>
      <input type="hidden" name="key" value={aliasKey} />
      <div className="flex flex-wrap items-center gap-2">
        <select name="kind" defaultValue={kind === "PENDING" ? "" : kind} className={field} aria-label={`Who is ${aliasKey}`} required>
          <option value="" disabled>Who is this?</option>
          <option value="USER">A current CRM agent</option>
          <option value="FORMER">A former agent</option>
          <option value="SYSTEM">A system or admin account</option>
        </select>
        <select name="userId" defaultValue={userId ?? ""} className={field} aria-label={`CRM agent for ${aliasKey}`}>
          <option value="">(only for a current agent)</option>
          {users.map((u) => (<option key={u.id} value={u.id}>{u.name}</option>))}
        </select>
        <button type="submit" disabled={pending} className={save}>{pending ? "Saving…" : "Save"}</button>
      </div>
      {state?.error ? <p className="mt-1 text-xs text-red-700 dark:text-red-400">{state.error}</p> : state?.success ? <p className="mt-1 text-xs text-green-700 dark:text-green-400">{state.success}</p> : null}
    </form>
  );
}
