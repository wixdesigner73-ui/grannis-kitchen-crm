"use client";

import { useActionState, useId, useState } from "react";
import { updateCustomerDetails } from "@/lib/actions/customers";
import { CopyButton } from "@/components/copy-button";

type Customer = {
  id: string;
  name: string;
  phone: string;
  email: string | null;
  address: string | null;
  city: string | null;
};

export function EditCustomerForm({ customer }: { customer: Customer }) {
  const [editing, setEditing] = useState(false);
  const [state, action, pending] = useActionState(updateCustomerDetails, undefined);
  const formId = useId();

  // Close the form once a save succeeds, without a useEffect: compare the
  // action state to the last one we've seen and adjust during render.
  const [handledState, setHandledState] = useState(state);
  if (state !== handledState) {
    setHandledState(state);
    if (state?.success && editing) setEditing(false);
  }

  if (!editing) {
    return (
      <div className="flex items-start justify-between gap-4">
        <div className="space-y-1 text-sm text-slate-600 dark:text-slate-300">
          <div className="flex flex-wrap items-center gap-1.5">
            <span>{customer.phone}</span>
            <CopyButton value={customer.phone} label="phone number" />
            {customer.city && <span>· {customer.city}</span>}
            {customer.email && <span>· {customer.email}</span>}
          </div>
          {customer.address && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span>{customer.address}</span>
              <CopyButton value={customer.address} label="address" />
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={() => setEditing(true)}
          className="shrink-0 rounded-md border border-slate-300 dark:border-slate-600 px-2 py-1 text-xs hover:bg-slate-50 dark:hover:bg-slate-700"
        >
          Edit details
        </button>
      </div>
    );
  }

  return (
    <form action={action} className="grid grid-cols-1 gap-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-4 sm:grid-cols-2">
      <input type="hidden" name="customerId" value={customer.id} />

      <div>
        <label htmlFor={`${formId}-name`} className="block text-xs font-medium text-slate-600 dark:text-slate-300">
          Name
        </label>
        <input
          id={`${formId}-name`}
          name="name"
          defaultValue={customer.name}
          required
          className="mt-1 w-full rounded-md border border-slate-300 dark:border-slate-600 px-3 py-2 text-sm focus:border-slate-500 dark:focus:border-slate-400 focus:outline-2 focus:outline-offset-1 focus:outline-slate-500 dark:focus:outline-slate-400 bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
        />
      </div>
      <div>
        <label htmlFor={`${formId}-phone`} className="block text-xs font-medium text-slate-600 dark:text-slate-300">
          Phone
        </label>
        <input
          id={`${formId}-phone`}
          name="phone"
          defaultValue={customer.phone}
          required
          className="mt-1 w-full rounded-md border border-slate-300 dark:border-slate-600 px-3 py-2 text-sm focus:border-slate-500 dark:focus:border-slate-400 focus:outline-2 focus:outline-offset-1 focus:outline-slate-500 dark:focus:outline-slate-400 bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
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
          defaultValue={customer.email ?? ""}
          className="mt-1 w-full rounded-md border border-slate-300 dark:border-slate-600 px-3 py-2 text-sm focus:border-slate-500 dark:focus:border-slate-400 focus:outline-2 focus:outline-offset-1 focus:outline-slate-500 dark:focus:outline-slate-400 bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
        />
      </div>
      <div>
        <label htmlFor={`${formId}-city`} className="block text-xs font-medium text-slate-600 dark:text-slate-300">
          City
        </label>
        <input
          id={`${formId}-city`}
          name="city"
          defaultValue={customer.city ?? ""}
          className="mt-1 w-full rounded-md border border-slate-300 dark:border-slate-600 px-3 py-2 text-sm focus:border-slate-500 dark:focus:border-slate-400 focus:outline-2 focus:outline-offset-1 focus:outline-slate-500 dark:focus:outline-slate-400 bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
        />
      </div>
      <div className="sm:col-span-2">
        <label htmlFor={`${formId}-address`} className="block text-xs font-medium text-slate-600 dark:text-slate-300">
          Address
        </label>
        <input
          id={`${formId}-address`}
          name="address"
          defaultValue={customer.address ?? ""}
          className="mt-1 w-full rounded-md border border-slate-300 dark:border-slate-600 px-3 py-2 text-sm focus:border-slate-500 dark:focus:border-slate-400 focus:outline-2 focus:outline-offset-1 focus:outline-slate-500 dark:focus:outline-slate-400 bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
        />
      </div>

      {state?.error && <p className="text-sm text-red-600 dark:text-red-400 sm:col-span-2">{state.error}</p>}

      <div className="flex gap-2 sm:col-span-2">
        <button
          type="submit"
          disabled={pending}
          className="rounded-md bg-slate-900 dark:bg-slate-200 px-4 py-2 text-sm font-medium text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-300 disabled:opacity-60"
        >
          {pending ? "Saving…" : "Save"}
        </button>
        <button
          type="button"
          onClick={() => setEditing(false)}
          className="rounded-md border border-slate-300 dark:border-slate-600 px-4 py-2 text-sm hover:bg-slate-100 dark:hover:bg-slate-700"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}
