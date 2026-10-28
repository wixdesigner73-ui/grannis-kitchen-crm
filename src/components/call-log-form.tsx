"use client";

import { useActionState, useEffect, useId, useRef, useState } from "react";
import { recordCallOutcome } from "@/lib/actions/calls";
import { NEW_PRODUCT_SENTINEL } from "@/lib/constants";
import { ProductCombobox, type ProductOption } from "@/components/product-combobox";

// The flags come from the disposition rules and are only set while RULES_MODE is ON (src/components/customer-profile-view.tsx).
type StatusOption = { key: string; label: string; noteRequired?: boolean; reasonRequired?: boolean; callbackRequired?: boolean; stopsCustomer?: boolean };

type OrderRow = { productId: string; quantity: number; newName: string; newPrice: string };

export function CallLogForm({
  customerId,
  statuses,
  products,
}: {
  customerId: string;
  statuses: StatusOption[];
  products: ProductOption[];
}) {
  const [state, action, pending] = useActionState(recordCallOutcome, undefined);
  const defaultOutcomeKey = statuses[0]?.key ?? "";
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
    if (state?.success) formRef.current?.reset();
  }, [state]);

  const isOrdered = outcomeKey === "ORDERED";
  const selected = statuses.find((s) => s.key === outcomeKey);

  return (
    <form
      ref={formRef}
      action={action}
      className="space-y-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-4 shadow-sm"
    >
      <input type="hidden" name="customerId" value={customerId} />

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
          <p className="text-xs font-medium text-slate-600 dark:text-slate-300">Order items</p>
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
        disabled={pending}
        className="rounded-md bg-slate-900 dark:bg-slate-200 px-4 py-2 text-sm font-medium text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-300 disabled:opacity-60"
      >
        {pending ? "Saving…" : "Log call"}
      </button>
    </form>
  );
}
