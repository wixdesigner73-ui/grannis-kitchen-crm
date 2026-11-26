"use client";

import { useActionState, useEffect, useId, useRef, useState } from "react";
import { recordCallOutcome } from "@/lib/actions/calls";
import { NEW_PRODUCT_SENTINEL } from "@/lib/constants";
import { ProductCombobox, type ProductOption } from "@/components/product-combobox";
import { indexForKey, shortcutFor } from "@/lib/workspace/keys";

// The flags come from the disposition rules and are only set while RULES_MODE is ON (src/components/customer-profile-view.tsx).
type StatusOption = { key: string; label: string; noteRequired?: boolean; reasonRequired?: boolean; callbackRequired?: boolean; stopsCustomer?: boolean };

type OrderRow = { productId: string; quantity: number; newName: string; newPrice: string };

// variant "buttons" is the call popup (WORKSPACE_MODE): large outcome buttons with number-key shortcuts, Enter to save,
// "Same as last order", and onSaved so the popup can open the next customer. The default variant is unchanged.
export function CallLogForm({
  customerId,
  statuses,
  products,
  variant = "select",
  lastOrderItems = [],
  onSaved,
}: {
  customerId: string;
  statuses: StatusOption[];
  products: ProductOption[];
  variant?: "select" | "buttons";
  lastOrderItems?: { productId: string; quantity: number }[];
  onSaved?: () => void;
}) {
  const [state, action, pending] = useActionState(recordCallOutcome, undefined);
  const buttons = variant === "buttons";
  const defaultOutcomeKey = buttons ? "" : (statuses[0]?.key ?? "");
  const defaultRows: OrderRow[] = [{ productId: products[0]?.id ?? "", quantity: 1, newName: "", newPrice: "" }];
  const [outcomeKey, setOutcomeKey] = useState(defaultOutcomeKey);
  const [rows, setRows] = useState<OrderRow[]>(defaultRows);
  const formRef = useRef<HTMLFormElement>(null);
  const formId = useId();
  const outcomeId = `${formId}-outcome`;
  const notesId = `${formId}-notes`;
  const durationId = `${formId}-duration`;
  const followUpId = `${formId}-followup`;

  // Local "now" formatted for a datetime-local input's min attribute, so
  // the browser's own picker won't let an agent schedule a follow-up in
  // the past.
  const nowLocalValue = (() => {
    const d = new Date();
    d.setSeconds(0, 0);
    d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
    return d.toISOString().slice(0, 16);
  })();

  // Once a call is successfully logged, clear the form for the next one
  // instead of leaving stale notes/outcome/order-items sitting there.
  // React state is reset during render (safe); the native <form> DOM reset
  // is a ref mutation, which isn't safe during render, so that part alone
  // lives in an effect.
  const [handledState, setHandledState] = useState(state);
  if (state !== handledState) {
    setHandledState(state);
    if (state?.success) {
      setOutcomeKey(defaultOutcomeKey);
      setRows(defaultRows);
    }
  }
  useEffect(() => {
    if (state?.success) {
      formRef.current?.reset();
      onSaved?.();
    }
    // onSaved is a new function on every render of the popup; only a new result should trigger it
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  // Popup only: number keys choose the outcome (not while typing in a field); Enter saves (a note box keeps Enter for a
  // new line, Ctrl+Enter saves from there; a focused button keeps its own Enter).
  useEffect(() => {
    if (!buttons) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Enter" && !e.shiftKey && !e.altKey && !e.metaKey) {
        const t = (e.target as HTMLElement | null)?.tagName;
        if (t === "BUTTON" || t === "A") return;
        if (t === "TEXTAREA" && !e.ctrlKey) return;
        e.preventDefault();
        if (outcomeKey && !pending) formRef.current?.requestSubmit();
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      const index = indexForKey(e.key, statuses.length);
      if (index !== null) {
        e.preventDefault();
        setOutcomeKey(statuses[index].key);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [buttons, statuses, outcomeKey, pending]);

  const isOrdered = outcomeKey === "ORDERED";
  const selected = statuses.find((s) => s.key === outcomeKey);

  return (
    <form
      ref={formRef}
      action={action}
      className="space-y-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-4 shadow-sm"
    >
      <input type="hidden" name="customerId" value={customerId} />

      {buttons && (
        <div>
          <p id={outcomeId} className="block text-xs font-medium text-slate-600 dark:text-slate-300">
            Outcome (press the number, then Enter to save)
          </p>
          <input type="hidden" name="outcomeKey" value={outcomeKey} />
          <div role="radiogroup" aria-labelledby={outcomeId} className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
            {statuses.map((s, i) => {
              const active = s.key === outcomeKey;
              return (
                <button
                  key={s.key}
                  type="button"
                  role="radio"
                  data-outcome={s.key}
                  aria-checked={active}
                  onClick={() => setOutcomeKey(s.key)}
                  className={`flex items-center gap-2 rounded-lg border px-3 py-3 text-left text-sm font-medium ${
                    active
                      ? "border-slate-900 dark:border-slate-200 bg-slate-900 dark:bg-slate-200 text-white dark:text-slate-900"
                      : "border-slate-300 dark:border-slate-600 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700"
                  }`}
                >
                  <span className="rounded bg-slate-200 dark:bg-slate-600 px-1.5 text-xs text-slate-800 dark:text-slate-100">{shortcutFor(i) ?? " "}</span>
                  {s.label}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {!buttons && (
      <div>
        <label htmlFor={outcomeId} className="block text-xs font-medium text-slate-600 dark:text-slate-300">
          Outcome
        </label>
        <select
          id={outcomeId}
          name="outcomeKey"
          value={outcomeKey}
          onChange={(e) => setOutcomeKey(e.target.value)}
          className="mt-1 w-full rounded-md border border-slate-300 dark:border-slate-600 px-3 py-2 text-sm focus:border-slate-500 dark:focus:border-slate-400 focus:outline-2 focus:outline-offset-1 focus:outline-slate-500 dark:focus:outline-slate-400"
        >
          {statuses.map((s) => (
            <option className="bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100" key={s.key} value={s.key}>
              {s.label}
            </option>
          ))}
        </select>
      </div>
      )}

      {selected?.reasonRequired && (
        <div>
          <label htmlFor={`${formId}-reason`} className="block text-xs font-medium text-slate-600 dark:text-slate-300">
            Reason (required)
          </label>
          <select
            id={`${formId}-reason`}
            name="reasonCode"
            required
            defaultValue=""
            className="mt-1 w-full rounded-md border border-slate-300 dark:border-slate-600 px-3 py-2 text-sm bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100"
          >
            <option value="" disabled>
              Choose a reason
            </option>
            <option value="price">Price</option>
            <option value="taste">Taste</option>
            <option value="health">Health</option>
            <option value="other">Other</option>
          </select>
        </div>
      )}

      {selected?.stopsCustomer && (
        <p className="rounded-md border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950 p-2 text-xs text-red-700 dark:text-red-300">
          This customer goes to the Stop list: no calls and no WhatsApp. Only a manager can take them off.
        </p>
      )}

      {outcomeKey === "FOLLOW_UP" && (
        <div>
          <label htmlFor={followUpId} className="block text-xs font-medium text-slate-600 dark:text-slate-300">
            {selected?.callbackRequired ? "Call back on (required)" : "Follow up on (optional — leave blank to use the default interval from Settings)"}
          </label>
          {selected?.callbackRequired && (
            <select
              name="preferredCallTime"
              defaultValue=""
              aria-label="Preferred time to call"
              className="mb-2 mt-1 w-full rounded-md border border-slate-300 dark:border-slate-600 px-3 py-2 text-sm bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100"
            >
              <option value="">No preferred time of day</option>
              <option value="morning">Prefers the morning</option>
              <option value="afternoon">Prefers the afternoon</option>
              <option value="evening">Prefers the evening</option>
            </select>
          )}
          <input
            id={followUpId}
            type="datetime-local"
            name="followUpAt"
            required={!!selected?.callbackRequired}
            min={nowLocalValue}
            className="mt-1 w-full rounded-md border border-slate-300 dark:border-slate-600 px-3 py-2 text-sm focus:border-slate-500 dark:focus:border-slate-400 focus:outline-2 focus:outline-offset-1 focus:outline-slate-500 dark:focus:outline-slate-400 bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100"
          />
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            The customer will appear in this agent&apos;s Callbacks list at this date/time.
          </p>
        </div>
      )}

      <div>
        <label htmlFor={notesId} className="block text-xs font-medium text-slate-600 dark:text-slate-300">
          Notes{selected?.noteRequired ? " (required)" : ""}
        </label>
        <textarea
          id={notesId}
          name="notes"
          required={!!selected?.noteRequired}
          rows={2}
          className="mt-1 w-full rounded-md border border-slate-300 dark:border-slate-600 px-3 py-2 text-sm focus:border-slate-500 dark:focus:border-slate-400 focus:outline-2 focus:outline-offset-1 focus:outline-slate-500 dark:focus:outline-slate-400 bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
        />
      </div>

      <div>
        <label htmlFor={durationId} className="block text-xs font-medium text-slate-600 dark:text-slate-300">
          Call duration (seconds, optional)
        </label>
        <input
          id={durationId}
          type="number"
          name="callDurationSeconds"
          min={0}
          className="mt-1 w-32 rounded-md border border-slate-300 dark:border-slate-600 px-3 py-2 text-sm focus:border-slate-500 dark:focus:border-slate-400 focus:outline-2 focus:outline-offset-1 focus:outline-slate-500 dark:focus:outline-slate-400 bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
        />
      </div>

      {isOrdered && (
        <div className="space-y-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-3">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-slate-600 dark:text-slate-300">Order items</p>
            {lastOrderItems.length > 0 && (
              <button
                type="button"
                onClick={() => setRows(lastOrderItems.map((i) => ({ productId: i.productId, quantity: i.quantity, newName: "", newPrice: "" })))}
                className="rounded-md border border-slate-300 dark:border-slate-600 px-2 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-800"
              >
                Same as last order
              </button>
            )}
          </div>
          {rows.map((row, i) => {
            const isNew = row.productId === NEW_PRODUCT_SENTINEL;
            return (
              <div key={i} className="flex items-center gap-2">
                {isNew ? (
                  <>
                    <input
                      type="text"
                      name="newProductName"
                      aria-label={`New product name for order item ${i + 1}`}
                      placeholder="New product name"
                      value={row.newName}
                      onChange={(e) => {
                        const next = [...rows];
                        next[i] = { ...row, newName: e.target.value };
                        setRows(next);
                      }}
                      className="flex-1 rounded-md border border-slate-300 dark:border-slate-600 px-2 py-1.5 text-sm"
                    />
                    <input
                      type="number"
                      name="newProductPrice"
                      aria-label={`New product price for order item ${i + 1}`}
                      placeholder="Price"
                      min={0}
                      value={row.newPrice}
                      onChange={(e) => {
                        const next = [...rows];
                        next[i] = { ...row, newPrice: e.target.value };
                        setRows(next);
                      }}
                      className="w-24 rounded-md border border-slate-300 dark:border-slate-600 px-2 py-1.5 text-sm"
                    />
                    {/* Keep indices aligned across productId/quantity/newProductName/newProductPrice on the server. */}
                    <input type="hidden" name="productId" value={NEW_PRODUCT_SENTINEL} />
                  </>
                ) : (
                  <>
                    <ProductCombobox
                      products={products}
                      value={row.productId}
                      ariaLabel={`Product for order item ${i + 1}`}
                      onChange={(productId) => {
                        const next = [...rows];
                        next[i] = { ...row, productId };
                        setRows(next);
                      }}
                    />
                    <input type="hidden" name="newProductName" value="" />
                    <input type="hidden" name="newProductPrice" value="" />
                  </>
                )}
                <input
                  type="number"
                  name="quantity"
                  aria-label={`Quantity for order item ${i + 1}`}
                  min={1}
                  value={row.quantity}
                  onChange={(e) => {
                    const next = [...rows];
                    next[i] = { ...row, quantity: Number(e.target.value) || 1 };
                    setRows(next);
                  }}
                  className="w-16 rounded-md border border-slate-300 dark:border-slate-600 px-2 py-1.5 text-sm"
                />
                <button
                  type="button"
                  onClick={() => {
                    const next = [...rows];
                    next[i] = isNew
                      ? { ...row, productId: products[0]?.id ?? "", newName: "", newPrice: "" }
                      : { ...row, productId: NEW_PRODUCT_SENTINEL, newName: "", newPrice: "" };
                    setRows(next);
                  }}
                  className="text-xs text-slate-600 dark:text-slate-300 hover:underline whitespace-nowrap"
                >
                  {isNew ? "Use catalog" : "New product"}
                </button>
                {rows.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setRows(rows.filter((_, idx) => idx !== i))}
                    className="text-xs text-red-600 dark:text-red-400 hover:underline"
                  >
                    Remove
                  </button>
                )}
              </div>
            );
          })}
          <button
            type="button"
            onClick={() => setRows([...rows, { productId: products[0]?.id ?? "", quantity: 1, newName: "", newPrice: "" }])}
            className="text-xs text-slate-600 dark:text-slate-300 hover:underline"
          >
            + Add another item
          </button>
        </div>
      )}

      {state?.error && <p className="text-sm text-red-600 dark:text-red-400">{state.error}</p>}

      <button
        type="submit"
        disabled={pending || (buttons && !outcomeKey)}
        className="rounded-md bg-slate-900 dark:bg-slate-200 px-4 py-2 text-sm font-medium text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-300 disabled:opacity-60"
      >
        {pending ? "Saving…" : "Log call"}
      </button>
    </form>
  );
}
