"use client";

import { useActionState, useState } from "react";
import { recordSaleForAgentAction } from "@/lib/actions/team-sales";
import { ProductCombobox, type ProductOption } from "@/components/product-combobox";

type Row = { productId: string; quantity: number };

const field = "mt-1 w-full rounded-md border border-slate-300 dark:border-slate-600 px-3 py-2 text-sm bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100";

// The form a manager uses to record a sale for an agent: products, the agent who gets the credit, and the required note.
export function TeamSaleForm({
  correctCallId = null,
  customerId,
  agents,
  defaultAgentId,
  products,
}: {
  correctCallId?: string | null; // set when this sale corrects an agent's call: the agent cannot be changed
  customerId: string;
  agents: { id: string; name: string; inactive: boolean }[];
  defaultAgentId: string | null;
  products: ProductOption[];
}) {
  const [state, action, pending] = useActionState(recordSaleForAgentAction, undefined);
  const [rows, setRows] = useState<Row[]>([{ productId: products[0]?.id ?? "", quantity: 1 }]);
  const total = rows.reduce((sum, r) => sum + (products.find((p) => p.id === r.productId)?.price ?? 0) * (Number.isFinite(r.quantity) ? r.quantity : 0), 0);

  return (
    <form action={action} className="space-y-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-5 shadow-sm">
      <input type="hidden" name="customerId" value={customerId} />
      {correctCallId && <input type="hidden" name="correctCallId" value={correctCallId} />}
      {correctCallId && <input type="hidden" name="agentId" value={defaultAgentId ?? ""} />}

      <div>
        <label htmlFor="agentId" className="block text-xs font-medium text-slate-600 dark:text-slate-300">
          Credit the sale to
        </label>
        <select id="agentId" name={correctCallId ? undefined : "agentId"} defaultValue={defaultAgentId ?? ""} required disabled={!!correctCallId} className={field}>
          <option value="" disabled>
            Choose an agent
          </option>
          {agents.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
              {a.inactive ? " (inactive)" : ""}
            </option>
          ))}
        </select>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Preselected: the last agent who called this customer, otherwise the agent they were assigned to.</p>
      </div>

      <div className="space-y-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-3">
        <p className="text-xs font-medium text-slate-600 dark:text-slate-300">Order items</p>
        {rows.map((row, i) => (
          <div key={i} className="flex items-center gap-2">
            <div className="flex-1">
              <ProductCombobox
                products={products}
                value={row.productId}
                ariaLabel={`Product for item ${i + 1}`}
                onChange={(productId) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, productId } : r)))}
              />
              {/* ProductCombobox already submits this row's productId; a second field here would double every item. */}
            </div>
            <input
              type="number"
              name="quantity"
              min={1}
              max={1000}
              value={row.quantity}
              aria-label={`Quantity for item ${i + 1}`}
              onChange={(e) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, quantity: Number(e.target.value) } : r)))}
              className="w-20 rounded-md border border-slate-300 dark:border-slate-600 px-2 py-1.5 text-sm bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100"
            />
            {rows.length > 1 && (
              <button type="button" onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))} className="text-xs text-slate-600 dark:text-slate-300 underline">
                Remove
              </button>
            )}
          </div>
        ))}
        <button type="button" onClick={() => setRows((rs) => [...rs, { productId: products[0]?.id ?? "", quantity: 1 }])} className="text-xs text-slate-700 dark:text-slate-200 underline">
          Add another product
        </button>
        <p className="text-sm text-slate-900 dark:text-slate-100">Total: Rs. {total.toLocaleString("en-PK", { maximumFractionDigits: 0 })}</p>
      </div>

      <div>
        <label htmlFor="note" className="block text-xs font-medium text-slate-600 dark:text-slate-300">
          Why you are recording this (required)
        </label>
        <textarea id="note" name="note" rows={3} required minLength={5} maxLength={1000} className={field} placeholder="For example: customer ordered by WhatsApp after the agent's No Answer; the agent's list had moved on." />
      </div>

      {state?.error && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-400">
          {state.error}
        </p>
      )}
      <button
        type="submit"
        disabled={pending}
        className="rounded-md bg-slate-900 dark:bg-slate-200 px-4 py-2 text-sm font-medium text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-300 disabled:opacity-60"
      >
        {pending ? "Recording…" : "Record the sale"}
      </button>
    </form>
  );
}
