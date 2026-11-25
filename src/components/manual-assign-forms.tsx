"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import {
  assignOneAction, confirmListAction, moveAction, previewListAction, searchCustomersForAssign, unassignAction,
  type FoundCustomer, type ListState, type MoveState,
} from "@/lib/actions/manual-assign";

const field = "rounded-md border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-700 px-2 py-1.5 text-sm text-slate-900 dark:text-slate-100";
const primary = "rounded-md bg-slate-900 dark:bg-slate-200 px-4 py-2 text-sm font-medium text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-300 disabled:opacity-60";
const plain = "rounded-md border border-slate-300 dark:border-slate-600 px-3 py-2 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-60";
const label = "block text-xs font-medium text-slate-600 dark:text-slate-300";

export type AgentOption = { id: string; name: string; onDuty?: boolean; active?: boolean };

function Msg({ state }: { state: { error?: string; success?: string } | undefined }) {
  if (!state) return null;
  return state.error ? <p role="alert" className="text-sm text-red-700 dark:text-red-400">{state.error}</p> : state.success ? <p role="status" className="text-sm text-green-700 dark:text-green-400">{state.success}</p> : null;
}

function AgentSelect({ name, agents, label: text, defaultValue }: { name: string; agents: AgentOption[]; label: string; defaultValue?: string }) {
  return (
    <div>
      <label className={label}>{text}</label>
      <select name={name} defaultValue={defaultValue ?? ""} required className={`mt-1 ${field}`}>
        <option value="" disabled>Choose an agent</option>
        {agents.map((a) => (
          <option key={a.id} value={a.id}>{a.name}{a.active === false ? " (deactivated)" : a.onDuty === false ? " (off duty)" : ""}</option>
        ))}
      </select>
    </div>
  );
}

// (a) One customer. Used on the customer page (customer fixed) and in the search box on the manual-assignment screen.
export function AssignOneForm({ customerId, assignedTo, agents, canOverride }: { customerId: string; assignedTo: string | null; agents: AgentOption[]; canOverride: boolean }) {
  const [state, action, pending] = useActionState(assignOneAction, undefined);
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="customerId" value={customerId} />
      <div className="flex flex-wrap items-end gap-3">
        <AgentSelect name="agentId" agents={agents} label="Give to" />
        {assignedTo && (
          <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200">
            <input type="checkbox" name="move" value="1" /> Move to this agent (now with {assignedTo})
          </label>
        )}
        <button type="submit" disabled={pending} className={primary}>{pending ? "Saving…" : "Assign"}</button>
      </div>
      {canOverride && (
        <div>
          <label className={label}>Owner override reason (only if the number is refused for a reason you want to override; never the Stop list)</label>
          <input name="overrideReason" maxLength={300} placeholder="At least 10 characters" className={`mt-1 w-full max-w-xl ${field}`} />
        </div>
      )}
      <Msg state={state} />
    </form>
  );
}

export function SearchAndAssign({ agents, canOverride }: { agents: AgentOption[]; canOverride: boolean }) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<FoundCustomer[]>([]);
  const [chosen, setChosen] = useState<FoundCustomer | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const onChange = (value: string) => {
    setQ(value);
    setChosen(null);
    if (timer.current) clearTimeout(timer.current);
    if (value.trim().length < 3) { setHits([]); return; }
    timer.current = setTimeout(async () => setHits(await searchCustomersForAssign(value)), 250);
  };
  return (
    <div className="space-y-3">
      <div>
        <label htmlFor="assign-search" className={label}>Find a customer by phone (any spelling) or name</label>
        <input id="assign-search" value={q} onChange={(e) => onChange(e.target.value)} autoComplete="off" className={`mt-1 w-full max-w-md ${field}`} placeholder="0300 1234567 or a name" />
      </div>
      {!chosen && hits.length > 0 && (
        <ul className="max-w-md divide-y divide-slate-200 dark:divide-slate-700 rounded-md border border-slate-200 dark:border-slate-700">
          {hits.map((h) => (
            <li key={h.id}>
              <button type="button" onClick={() => setChosen(h)} className="flex w-full justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-slate-50 dark:hover:bg-slate-700">
                <span>{h.name} <span className="text-slate-500 dark:text-slate-400">{h.phone}</span></span>
                {h.assignedTo && <span className="text-xs text-amber-700 dark:text-amber-400">with {h.assignedTo}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {chosen && (
        <div className="rounded-md border border-slate-200 dark:border-slate-700 p-3">
          <p className="mb-2 text-sm font-medium text-slate-900 dark:text-slate-100">{chosen.name} · {chosen.phone}</p>
          <AssignOneForm key={chosen.id} customerId={chosen.id} assignedTo={chosen.assignedTo} agents={agents} canOverride={canOverride} />
        </div>
      )}
    </div>
  );
}

// (b) A pasted or uploaded list: check it first, read what will happen, then assign.
export function ListAssignForm({ agents, canOverride }: { agents: AgentOption[]; canOverride: boolean }) {
  const [preview, previewAction, checking] = useActionState<ListState, FormData>(previewListAction, undefined);
  const [result, confirmAction, saving] = useActionState<ListState, FormData>(confirmListAction, undefined);
  const shown = result?.preview ?? preview?.preview;
  const c = shown?.counts;
  return (
    <form className="space-y-3" encType="multipart/form-data">
      <div className="flex flex-wrap items-end gap-3">
        <AgentSelect name="agentId" agents={agents} label="Give to" />
        <div>
          <label className={label}>Or upload a .csv / .txt file</label>
          <input type="file" name="file" accept=".csv,.txt,text/csv,text/plain" className="mt-1 text-sm" />
        </div>
      </div>
      <div>
        <label className={label}>Phone numbers, one per line (any spelling)</label>
        <textarea name="phones" rows={6} className={`mt-1 w-full max-w-xl font-mono ${field}`} placeholder={"0300 1234567\n+92 301 7654321"} />
      </div>
      <div className="flex flex-wrap gap-3">
        <button type="submit" formAction={previewAction} disabled={checking} className={plain}>{checking ? "Checking…" : "Check the list"}</button>
      </div>
      <Msg state={preview?.error ? { error: preview.error } : undefined} />

      {shown && c && (
        <div className="space-y-3 rounded-lg border border-slate-200 dark:border-slate-700 p-4">
          <p className="text-sm font-medium text-slate-900 dark:text-slate-100">For {shown.agentName}: {shown.rows.length} numbers read</p>
          <ul className="grid gap-1 text-sm text-slate-700 dark:text-slate-200 sm:grid-cols-2">
            <li>Ready to assign: <b>{c.READY}</b></li>
            <li>Already with this agent: {c.ALREADY_WITH_AGENT}</li>
            <li>Assigned to another agent: <b>{c.ELSEWHERE}</b></li>
            <li>Not allowed right now (recently ordered, paused …): <b>{c.REFUSED}</b></li>
            <li>On the Stop list / Do Not Call Again: {c.STOPPED}</li>
            <li>Not in the CRM: {c.UNKNOWN}</li>
            {shown.unusable.length > 0 && <li>Not usable as phone numbers: {shown.unusable.length} (lines {shown.unusable.slice(0, 5).map((u) => u.line).join(", ")}{shown.unusable.length > 5 ? " …" : ""})</li>}
            {shown.duplicates > 0 && <li>Repeated numbers counted once: {shown.duplicates}</li>}
          </ul>
          <div className="max-h-72 overflow-y-auto rounded-md border border-slate-200 dark:border-slate-700">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300"><tr><th className="px-2 py-1">Phone</th><th className="px-2 py-1">Customer</th><th className="px-2 py-1">Result</th></tr></thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
                {shown.rows.map((r, i) => (
                  <tr key={i}>
                    <td className="px-2 py-1 whitespace-nowrap">{r.phone}</td>
                    <td className="px-2 py-1">{r.name ?? ""}</td>
                    <td className="px-2 py-1">
                      {r.label}
                      {r.elsewhere ? ` (with ${r.elsewhere})` : ""}
                      {r.reasons.length > 0 && <span className="block text-slate-500 dark:text-slate-400">{r.reasons.join(" ")}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <input type="hidden" name="previewHash" value={shown.hash} />
          {c.ELSEWHERE > 0 || c.REFUSED > 0 ? (
            <div className="space-y-2">
              {c.ELSEWHERE > 0 && (
                <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200">
                  <input type="checkbox" name="move" value="1" /> Move the {c.ELSEWHERE} numbers that belong to another agent to this agent
                </label>
              )}
              {c.REFUSED > 0 && (canOverride ? (
                <div>
                  <label className={label}>Owner override for the {c.REFUSED} refused numbers: write why (at least 10 characters), or leave empty to skip them</label>
                  <input name="overrideReason" maxLength={300} className={`mt-1 w-full max-w-xl ${field}`} />
                </div>
              ) : (
                <p className="text-sm text-slate-600 dark:text-slate-300">The {c.REFUSED} refused numbers will be skipped. Only the Owner can override.</p>
              ))}
            </div>
          ) : null}
          <button type="submit" formAction={confirmAction} disabled={saving || c.READY + c.ELSEWHERE + c.REFUSED === 0} className={primary}>{saving ? "Assigning…" : "Assign these numbers"}</button>
        </div>
      )}
      <Msg state={result?.error ? { error: result.error } : result?.success ? { success: result.success } : undefined} />
    </form>
  );
}

// (c) Move the remaining numbers from one agent to another.
export function MoveForm({ from, to, canOverride }: { from: AgentOption[]; to: AgentOption[]; canOverride: boolean }) {
  const [state, action, pending] = useActionState<MoveState, FormData>(moveAction, undefined);
  const k = state?.check;
  return (
    <form action={action} className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        <AgentSelect name="fromAgentId" agents={from} label="Take the remaining numbers from" />
        <AgentSelect name="toAgentId" agents={to} label="Give them to" />
        <div>
          <label className={label}>Which numbers</label>
          <select name="scope" defaultValue="ALL" className={`mt-1 ${field}`}>
            <option value="ALL">All remaining (today and carried)</option>
            <option value="TODAY">Only today&apos;s new</option>
            <option value="CARRIED">Only carried forward</option>
          </select>
        </div>
        <div>
          <label className={label}>At most (optional)</label>
          <input name="limit" inputMode="numeric" className={`mt-1 w-24 ${field}`} placeholder="all" />
        </div>
      </div>
      {canOverride && (
        <div>
          <label className={label}>Owner override reason (for numbers refused only for an overridable reason; leave empty to skip them)</label>
          <input name="overrideReason" maxLength={300} className={`mt-1 w-full max-w-xl ${field}`} />
        </div>
      )}
      <div className="flex gap-3">
        <button type="submit" name="intent" value="check" disabled={pending} className={plain}>Check first</button>
        <button type="submit" name="intent" value="move" disabled={pending} className={primary}>{pending ? "Working…" : "Move the numbers"}</button>
      </div>
      {k && (
        <p className="text-sm text-slate-700 dark:text-slate-200">
          {k.fromName} has {k.remaining.total} remaining numbers ({k.remaining.today} new today, {k.remaining.carried} carried). If moved to {k.toName}:
          {" "}{k.counts.ELSEWHERE} can move, {k.counts.REFUSED} are refused for a reason, {k.counts.STOPPED} are on the Stop list and stay where they are.
        </p>
      )}
      <Msg state={state} />
    </form>
  );
}

export function UnassignButton({ customerId }: { customerId: string }) {
  const [state, action, pending] = useActionState(unassignAction, undefined);
  return (
    <form action={action} className="inline">
      <input type="hidden" name="customerId" value={customerId} />
      <button type="submit" disabled={pending} className="text-xs text-red-600 dark:text-red-400 hover:underline">{pending ? "…" : "Return to pool"}</button>
      <Msg state={state} />
    </form>
  );
}
