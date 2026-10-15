"use client";

import { useActionState, useId, useState } from "react";
import { createProduct, updateProduct } from "@/lib/actions/products";

const fieldClass =
  "mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-500 focus:outline-2 focus:outline-offset-1 focus:outline-slate-500 dark:border-slate-600 dark:bg-slate-700 dark:text-slate-100 dark:focus:border-slate-400 dark:focus:outline-slate-400";

export function AddProductForm() {
  const [state, action, pending] = useActionState(createProduct, undefined);
  const formId = useId();

  return (
    <form action={action} className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-700 dark:bg-slate-800 sm:grid-cols-5">
      <div>
        <label htmlFor={`${formId}-name`} className="block text-xs font-medium text-slate-600 dark:text-slate-300">Name</label>
        <input id={`${formId}-name`} name="name" required className={fieldClass} />
      </div>
      <div>
        <label htmlFor={`${formId}-sku`} className="block text-xs font-medium text-slate-600 dark:text-slate-300">SKU (optional)</label>
        <input id={`${formId}-sku`} name="sku" className={fieldClass} />
      </div>
      <div>
        <label htmlFor={`${formId}-price`} className="block text-xs font-medium text-slate-600 dark:text-slate-300">Price (Rs.)</label>
        <input id={`${formId}-price`} name="price" type="number" min={0} step="0.01" required className={fieldClass} />
      </div>
      <div>
        <label htmlFor={`${formId}-category`} className="block text-xs font-medium text-slate-600 dark:text-slate-300">Category</label>
        <input id={`${formId}-category`} name="category" className={fieldClass} />
      </div>
      <div className="flex flex-col justify-end gap-2">
        <label className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300">
          <input type="checkbox" name="isBundle" /> Bundle
        </label>
        <button
          type="submit"
          disabled={pending}
          className="rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-60 dark:bg-slate-200 dark:text-slate-900 dark:hover:bg-slate-300"
        >
          {pending ? "Adding…" : "Add product"}
        </button>
      </div>
      {state?.error && <p className="text-sm text-red-600 dark:text-red-400 sm:col-span-5">{state.error}</p>}
      {state?.success && <p className="text-sm text-green-600 dark:text-green-400 sm:col-span-5">{state.success}</p>}
    </form>
  );
}

type Product = { id: string; name: string; sku: string | null; price: number; category: string | null; isBundle: boolean };

export function ProductRow({ product }: { product: Product }) {
  const [editing, setEditing] = useState(false);
  const [state, action, pending] = useActionState(updateProduct, undefined);
  const formId = useId();

  const [handledState, setHandledState] = useState(state);
  if (state !== handledState) {
    setHandledState(state);
    if (state?.success && editing) setEditing(false);
  }

  if (!editing) {
    return (
      <div className="grid grid-cols-[2fr_1fr_1fr_1fr_0.7fr_auto] items-center gap-2 border-b border-slate-100 px-4 py-2 text-sm last:border-0 dark:border-slate-800">
        <span className="text-slate-900 dark:text-slate-100">{product.name}</span>
        <span className="text-slate-600 dark:text-slate-300">{product.sku ?? "—"}</span>
        <span className="text-slate-600 dark:text-slate-300">Rs. {product.price.toLocaleString("en-PK")}</span>
        <span className="text-slate-600 dark:text-slate-300">{product.category ?? "—"}</span>
        <span className="text-slate-600 dark:text-slate-300">{product.isBundle ? "Yes" : "No"}</span>
        <button
          type="button"
          onClick={() => setEditing(true)}
          className="justify-self-start rounded-md border border-slate-300 px-2 py-1 text-xs hover:bg-slate-50 dark:border-slate-600 dark:hover:bg-slate-700"
        >
          Edit
        </button>
      </div>
    );
  }

  return (
    <form action={action} className="grid grid-cols-1 gap-2 border-b border-slate-100 bg-slate-50 p-3 sm:grid-cols-[2fr_1fr_1fr_1fr_0.7fr_auto] sm:items-end dark:border-slate-800 dark:bg-slate-900">
      <input type="hidden" name="productId" value={product.id} />
      <div>
        <label htmlFor={`${formId}-name`} className="block text-[10px] font-medium text-slate-600 dark:text-slate-300">Name</label>
        <input id={`${formId}-name`} name="name" defaultValue={product.name} required className={fieldClass} />
      </div>
      <div>
        <label htmlFor={`${formId}-sku`} className="block text-[10px] font-medium text-slate-600 dark:text-slate-300">SKU</label>
        <input id={`${formId}-sku`} name="sku" defaultValue={product.sku ?? ""} className={fieldClass} />
      </div>
      <div>
        <label htmlFor={`${formId}-price`} className="block text-[10px] font-medium text-slate-600 dark:text-slate-300">Price</label>
        <input id={`${formId}-price`} name="price" type="number" min={0} step="0.01" defaultValue={product.price} required className={fieldClass} />
      </div>
      <div>
        <label htmlFor={`${formId}-category`} className="block text-[10px] font-medium text-slate-600 dark:text-slate-300">Category</label>
        <input id={`${formId}-category`} name="category" defaultValue={product.category ?? ""} className={fieldClass} />
      </div>
      <label className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300">
        <input type="checkbox" name="isBundle" defaultChecked={product.isBundle} /> Bundle
      </label>
      <div className="flex gap-2">
        <button type="submit" disabled={pending} className="rounded-md bg-slate-900 px-3 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-60 dark:bg-slate-200 dark:text-slate-900 dark:hover:bg-slate-300">
          {pending ? "Saving…" : "Save"}
        </button>
        <button type="button" onClick={() => setEditing(false)} className="rounded-md border border-slate-300 px-3 py-2 text-xs hover:bg-slate-100 dark:border-slate-600 dark:hover:bg-slate-700">
          Cancel
        </button>
      </div>
      {state?.error && <p className="text-xs text-red-600 dark:text-red-400 sm:col-span-6">{state.error}</p>}
    </form>
  );
}
