"use client";

import { useActionState } from "react";
import { fixHeldPhone, ignoreHeldRow, mapEtapsUser, mapStatusWordAction, type HeldActionState } from "@/lib/actions/etaps-held";

const field = "rounded-md border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-700 px-2 py-1.5 text-sm text-slate-900 dark:text-slate-100";
const save = "rounded-md bg-slate-900 dark:bg-slate-200 px-3 py-1.5 text-sm font-medium text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-300 disabled:opacity-60";
const plain = "rounded-md border border-slate-300 dark:border-slate-600 px-3 py-1.5 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-60";

function Message({ state }: { state: HeldActionState }) {
  if (!state) return null;
  return state.error ? <p className="mt-1 text-xs text-red-700 dark:text-red-400">{state.error}</p> : <p className="mt-1 text-xs text-green-700 dark:text-green-400">{state.success}</p>;
}

export const ROLE_OPTIONS: { value: string; label: string }[] = [
  { value: "WEBSITE", label: "Website (Shopify)" },
  { value: "CALL_AGENT", label: "Call agent" },
  { value: "CSR", label: "CSR" },
  { value: "WHATSAPP_OPERATOR", label: "WhatsApp operator" },
  { value: "OTHER", label: "Other staff (counts as CSR)" },
  { value: "IGNORED", label: "Ignore this name" },
];

export function RoleForm({ username, current }: { username: string; current: string | null }) {
  const [state, action, pending] = useActionState(mapEtapsUser, undefined);
  return (
    <form action={action}>
      <input type="hidden" name="username" value={username} />
      <div className="flex items-center gap-2">
        <select name="role" defaultValue={current ?? ""} className={field} aria-label={`Role for ${username}`} required>
          <option value="" disabled>
            Who is this?
          </option>
          {ROLE_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        <button type="submit" disabled={pending} className={save}>
          {pending ? "Saving…" : "Save"}
        </button>
      </div>
      <Message state={state} />
    </form>
  );
}

export function StatusWordForm({ word }: { word: string }) {
  const [state, action, pending] = useActionState(mapStatusWordAction, undefined);
  return (
    <form action={action}>
      <input type="hidden" name="word" value={word} />
      <div className="flex items-center gap-2">
        <select name="state" defaultValue="" className={field} aria-label={`Meaning of ${word}`} required>
          <option value="" disabled>
            What does it mean?
          </option>
          <option value="OPEN">Open (received or on hold)</option>
          <option value="SHIPPED">Shipped</option>
          <option value="DELIVERED">Delivered</option>
          <option value="RETURNED">Returned</option>
          <option value="CANCELLED">Cancelled</option>
        </select>
        <button type="submit" disabled={pending} className={save}>
          {pending ? "Saving…" : "Save"}
        </button>
      </div>
      <Message state={state} />
    </form>
  );
}

export function PhoneFixForm({ id, defaultPhone }: { id: string; defaultPhone: string }) {
  const [state, action, pending] = useActionState(fixHeldPhone, undefined);
  return (
    <form action={action}>
      <input type="hidden" name="id" value={id} />
      <div className="flex items-center gap-2">
        <input name="phone" defaultValue={defaultPhone} className={`${field} w-44`} aria-label="Corrected phone number" required />
        <button type="submit" disabled={pending} className={save}>
          {pending ? "Saving…" : "Fix and create order"}
        </button>
      </div>
      <Message state={state} />
    </form>
  );
}

export function IgnoreForm({ id }: { id: string }) {
  const [state, action, pending] = useActionState(ignoreHeldRow, undefined);
  return (
    <form action={action}>
      <input type="hidden" name="id" value={id} />
      <div className="flex items-center gap-2">
        <input name="note" placeholder="Why ignore it?" className={`${field} w-44`} aria-label="Reason for ignoring this row" required minLength={5} />
        <button type="submit" disabled={pending} className={plain}>
          {pending ? "Saving…" : "Ignore"}
        </button>
      </div>
      <Message state={state} />
    </form>
  );
}
