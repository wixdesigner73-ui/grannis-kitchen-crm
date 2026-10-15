"use client";

import { useActionState } from "react";
import { importCustomersCsv } from "@/lib/actions/import";

export function CsvImportForm() {
  const [state, action, pending] = useActionState(importCustomersCsv, undefined);

  return (
    <div className="space-y-4">
      <form action={action} className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-5 shadow-sm">
        <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">CSV file</label>
        <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
          Expected columns: name, phone, email (optional), address (optional), city (optional).
        </p>
        <input type="file" name="file" accept=".csv,text/csv" required className="mt-2 text-sm bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500" />
        <div className="mt-3">
          <button
            type="submit"
            disabled={pending}
            className="rounded-md bg-slate-900 dark:bg-slate-200 px-4 py-2 text-sm font-medium text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-300 disabled:opacity-60"
          >
            {pending ? "Importing…" : "Import"}
          </button>
        </div>
        {state?.error && <p className="mt-2 text-sm text-red-600 dark:text-red-400">{state.error}</p>}
      </form>

      {state?.summary && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-5 shadow-sm">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Import completed</h3>
          <dl className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
            <Stat label="New customers" value={state.summary.newCustomers} />
            <Stat label="Updated customers" value={state.summary.updatedCustomers} />
            <Stat label="Duplicates skipped" value={state.summary.duplicatesSkipped} />
            <Stat label="Invalid records" value={state.summary.invalidRecords} />
            <Stat label="Total processed" value={state.summary.totalProcessed} />
          </dl>

          {state.summary.invalidRows.length > 0 && (
            <div className="mt-4">
              <p className="text-xs font-medium text-slate-600 dark:text-slate-300">Invalid rows (first 20):</p>
              <ul className="mt-1 space-y-0.5 text-xs text-red-600 dark:text-red-400">
                {state.summary.invalidRows.map((r) => (
                  <li key={r.row}>
                    Row {r.row}: {r.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div>
      <dt className="text-xs text-slate-600 dark:text-slate-300">{label}</dt>
      <dd className="mt-0.5 text-lg font-semibold text-slate-900 dark:text-slate-100">{value}</dd>
    </div>
  );
}
