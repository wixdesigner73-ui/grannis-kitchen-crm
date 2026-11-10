"use client";

import { useActionState, useId, useState } from "react";
import { correctCallDispositionAction } from "@/lib/actions/correction";

export type CorrectionStatus = { key: string; label: string; callbackRequired?: boolean; reasonRequired?: boolean };

const REASONS = ["price", "taste", "health", "other"];
const field = "mt-1 w-full rounded-md border border-slate-300 dark:border-slate-600 px-2 py-1.5 text-sm bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100";

// "Correct disposition" on one call (Owner and Manager, T-CORRECT). Opens a small form: the right disposition, the reason,
// a date for a Follow Up, and an extra confirmation when the wrong call created an order (which is then voided, never deleted).
export function CorrectDispositionForm({
  callLogId,
  currentKey,
  currentLabel,
  statuses,
  orderAmountLabel,
  returnTo,
  isLatestCall = true,
}: {
  callLogId: string;
  currentKey: string;
  currentLabel: string;
  statuses: CorrectionStatus[];
  orderAmountLabel?: string | null; // set when the call has an order that is not voided, e.g. "Rs. 3,000"
  returnTo: string;
  isLatestCall?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState(correctCallDispositionAction, undefined);
  const options = statuses.filter((s) => s.key !== currentKey);
  const [newKey, setNewKey] = useState(options[0]?.key ?? "");
  // Controlled fields: after a refused save React would otherwise clear the form, and the manager would have to write the reason again.
  const [note, setNote] = useState("");
  const [followUp, setFollowUp] = useState("");
  const [reasonCode, setReasonCode] = useState("");
  const [confirmVoid, setConfirmVoid] = useState(false);
  const chosen = statuses.find((s) => s.key === newKey);
  const id = useId();

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="rounded-md border border-slate-300 dark:border-slate-600 px-2 py-1 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700">
        Correct disposition
      </button>
    );
  }

  const toOrdered = newKey === "ORDERED";
  return (
    <form action={action} className="mt-2 w-full max-w-md space-y-2 rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950 p-3 text-left text-sm">
      <input type="hidden" name="callLogId" value={callLogId} />
      <input type="hidden" name="expectedOutcomeKey" value={currentKey} />
      <input type="hidden" name="returnTo" value={returnTo} />
      <p className="text-xs text-slate-700 dark:text-slate-200">
        Now: <strong>{currentLabel}</strong>. The original outcome is kept on the call.
        {!isLatestCall && " This is not the customer's latest call: only the record, its callback and its order are corrected; the customer keeps the state set by their later call."}
      </p>

      <div>
        <label htmlFor={`${id}-new`} className="block text-xs font-medium text-slate-700 dark:text-slate-200">Correct disposition</label>
        <select id={`${id}-new`} name="newOutcomeKey" value={newKey} onChange={(e) => setNewKey(e.target.value)} className={field}>
          {options.map((s) => (
            <option key={s.key} value={s.key}>{s.label}</option>
          ))}
        </select>
      </div>

      {toOrdered ? (
        <p className="text-xs text-slate-700 dark:text-slate-200">Ordered needs the products and the price, so you will go to Record a sale next. The sale is credited to the agent of this call.</p>
      ) : (
        <>
          {(chosen?.callbackRequired || newKey === "FOLLOW_UP") && isLatestCall && (
            <div>
              <label htmlFor={`${id}-fu`} className="block text-xs font-medium text-slate-700 dark:text-slate-200">Follow-up date and time</label>
              <input id={`${id}-fu`} type="datetime-local" name="followUpAt" value={followUp} onChange={(e) => setFollowUp(e.target.value)} required className={field} />
            </div>
          )}
          {chosen?.reasonRequired && (
            <div>
              <label htmlFor={`${id}-rc`} className="block text-xs font-medium text-slate-700 dark:text-slate-200">Reason</label>
              <select id={`${id}-rc`} name="reasonCode" required value={reasonCode} onChange={(e) => setReasonCode(e.target.value)} className={field}>
                <option value="" disabled>Choose a reason</option>
                {REASONS.map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
            </div>
          )}
          <div>
            <label htmlFor={`${id}-note`} className="block text-xs font-medium text-slate-700 dark:text-slate-200">Why is it being corrected? (required)</label>
            <textarea id={`${id}-note`} name="note" required minLength={5} maxLength={1000} rows={2} value={note} onChange={(e) => setNote(e.target.value)} className={field} />
          </div>
          {orderAmountLabel && (
            <label className="flex items-start gap-2 text-xs text-red-800 dark:text-red-200">
              <input type="checkbox" name="confirmVoid" checked={confirmVoid} onChange={(e) => setConfirmVoid(e.target.checked)} className="mt-0.5" />
              <span>This call created an order of {orderAmountLabel}. Void it: it leaves revenue and all totals (it is kept, never deleted).</span>
            </label>
          )}
        </>
      )}

      {state?.error && <p role="alert" className="text-xs text-red-700 dark:text-red-300">{state.error}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={pending} className="rounded-md bg-slate-900 dark:bg-slate-100 px-3 py-1.5 text-xs font-medium text-white dark:text-slate-900 disabled:opacity-60">
          {pending ? "Saving…" : toOrdered ? "Continue to Record a sale" : "Save correction"}
        </button>
        <button type="button" onClick={() => setOpen(false)} className="rounded-md border border-slate-300 dark:border-slate-600 px-3 py-1.5 text-xs">Cancel</button>
      </div>
    </form>
  );
}
