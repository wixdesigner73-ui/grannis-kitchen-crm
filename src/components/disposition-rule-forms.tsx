"use client";

import { useActionState } from "react";
import { applyAgreedDefaultsAction, saveDispositionRule, turnOnRulesAction, type RuleState } from "@/lib/actions/disposition-rules";

const field = "rounded-md border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-700 px-2 py-1.5 text-sm text-slate-900 dark:text-slate-100 disabled:opacity-60";
const save = "rounded-md bg-slate-900 dark:bg-slate-200 px-3 py-1.5 text-sm font-medium text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-300 disabled:opacity-60";

function Message({ state }: { state: RuleState }) {
  if (!state) return null;
  return state.error ? <p className="mt-1 text-xs text-red-700 dark:text-red-400">{state.error}</p> : <p className="mt-1 text-xs text-green-700 dark:text-green-400">{state.success}</p>;
}

export type RuleRow = {
  id: string; key: string; label: string; isFixedStop: boolean; stopReasonLabel: string | null;
  retryMode: string | null; retryAfterMinutes: number | null; pauseWorkingDays: number | null; attemptsBeforeLongPause: number | null; longPauseWorkingDays: number | null;
  noteRequired: boolean; reasonRequired: boolean; callbackRequired: boolean; pausesWhatsapp: boolean; createsPendingSale: boolean; earnsCommission: boolean;
};

const MODES: { value: string; label: string }[] = [
  { value: "", label: "No automatic recontact" },
  { value: "NEXT_WORKING_DAY_OTHER_WINDOW", label: "Next working day, different time of day" },
  { value: "SAME_DAY_LATER_OR_NEXT_DAY", label: "Same day later, or next working day" },
  { value: "FIXED_WORKING_DAYS", label: "After a pause (working days)" },
  { value: "NONE", label: "None (the callback decides)" },
];

export function RuleForm({ rule }: { rule: RuleRow }) {
  const [state, action, pending] = useActionState(saveDispositionRule, undefined);
  const num = (name: string, label: string, value: number | null) => (
    <label className="text-xs text-slate-600 dark:text-slate-300">
      {label}
      <input name={name} defaultValue={value ?? ""} inputMode="numeric" className={`${field} mt-1 block w-20`} />
    </label>
  );
  const box = (name: string, label: string, checked: boolean) => (
    <label className="flex items-center gap-1.5 text-xs text-slate-700 dark:text-slate-200">
      <input type="checkbox" name={name} defaultChecked={checked} /> {label}
    </label>
  );
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="id" value={rule.id} />
      {rule.isFixedStop ? (
        <p className="text-xs text-slate-600 dark:text-slate-300">
          Always goes to the Stop list ({rule.stopReasonLabel}). It cannot be given a pause time.
        </p>
      ) : (
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-xs text-slate-600 dark:text-slate-300">
            When the customer comes back
            <select name="retryMode" defaultValue={rule.retryMode ?? ""} className={`${field} mt-1 block`}>
              {MODES.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
          {num("pauseWorkingDays", "Pause (working days)", rule.pauseWorkingDays)}
          {num("retryAfterMinutes", "Retry after (minutes)", rule.retryAfterMinutes)}
          {num("attemptsBeforeLongPause", "Attempts before longer pause", rule.attemptsBeforeLongPause)}
          {num("longPauseWorkingDays", "Longer pause (working days)", rule.longPauseWorkingDays)}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-4">
        {box("noteRequired", "Note required", rule.noteRequired)}
        {!rule.isFixedStop && box("reasonRequired", "Reason required", rule.reasonRequired)}
        {!rule.isFixedStop && box("callbackRequired", "Callback date required", rule.callbackRequired)}
        {box("pausesWhatsapp", "No bulk WhatsApp during the pause", rule.pausesWhatsapp)}
        <span className="text-xs text-slate-500 dark:text-slate-400">
          {rule.createsPendingSale ? "Creates a pending sale. " : ""}
          {rule.earnsCommission ? "Earns commission." : ""}
        </span>
        <button type="submit" disabled={pending} className={save}>
          {pending ? "Saving…" : "Save"}
        </button>
      </div>
      <Message state={state} />
    </form>
  );
}

export function ApplyDefaultsForm({ hash, count }: { hash: string; count: number }) {
  const [state, action, pending] = useActionState(applyAgreedDefaultsAction, undefined);
  return (
    <form action={action}>
      <input type="hidden" name="previewHash" value={hash} />
      <button type="submit" disabled={pending || count === 0} className={save}>
        {pending ? "Applying…" : count === 0 ? "Nothing to apply" : `Apply these ${count} change${count === 1 ? "" : "s"}`}
      </button>
      <Message state={state} />
    </form>
  );
}

export function TurnOnRulesForm({ hash }: { hash: string }) {
  const [state, action, pending] = useActionState(turnOnRulesAction, undefined);
  return (
    <form action={action}>
      <input type="hidden" name="previewHash" value={hash} />
      <button type="submit" disabled={pending} className={save}>
        {pending ? "Turning on…" : "Turn the new rules on"}
      </button>
      <Message state={state} />
    </form>
  );
}
