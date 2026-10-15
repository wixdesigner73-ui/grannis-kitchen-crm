"use client";

import { useActionState } from "react";
import { createCampaign, addCampaignMembers } from "@/lib/actions/campaigns";

const SEGMENTS = ["VIP / Premium", "Loyal", "Regular", "Developing", "New Customer", "Dormant", "Lost", "At Risk"];
const CAMPAIGN_TYPES = [
  "VIP Reactivation",
  "Dormant Customer Win-Back",
  "Cross-Sell Campaign",
  "New Product Campaign",
  "Seasonal Campaign",
  "Other",
];

export function CreateCampaignForm() {
  const [state, action, pending] = useActionState(createCampaign, undefined);

  return (
    <form action={action} className="space-y-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-5 shadow-sm">
      <div>
        <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">Campaign name</label>
        <input
          name="name"
          required
          className="mt-1 w-full rounded-md border border-slate-300 dark:border-slate-600 px-3 py-2 text-sm bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
        />
      </div>
      <div>
        <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">Type</label>
        <select name="type" className="mt-1 w-full rounded-md border border-slate-300 dark:border-slate-600 px-3 py-2 text-sm bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500">
          {CAMPAIGN_TYPES.map((t) => (
            <option className="bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100" key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">Description</label>
        <textarea name="description" rows={2} className="mt-1 w-full rounded-md border border-slate-300 dark:border-slate-600 px-3 py-2 text-sm bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500" />
      </div>
      <div>
        <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">Target segments (optional — auto-adds matching customers)</label>
        <div className="mt-2 grid grid-cols-2 gap-1 sm:grid-cols-4">
          {SEGMENTS.map((s) => (
            <label key={s} className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300">
              <input type="checkbox" name="segment" value={s} />
              {s}
            </label>
          ))}
        </div>
      </div>
      {state?.error && <p className="text-sm text-red-600 dark:text-red-400">{state.error}</p>}
      <button
        type="submit"
        disabled={pending}
        className="rounded-md bg-slate-900 dark:bg-slate-200 px-4 py-2 text-sm font-medium text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-300 disabled:opacity-60"
      >
        {pending ? "Creating…" : "Create campaign"}
      </button>
    </form>
  );
}

export function AddCampaignMembersForm({
  campaignId,
  candidates,
}: {
  campaignId: string;
  candidates: { id: string; name: string; phone: string; segment: string | null }[];
}) {
  const [state, action, pending] = useActionState(addCampaignMembers, undefined);

  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="campaignId" value={campaignId} />
      <div className="max-h-64 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-3">
        {candidates.map((c) => (
          <label key={c.id} className="flex items-center gap-2 py-1 text-sm">
            <input type="checkbox" name="customerId" value={c.id} />
            <span>
              {c.name} <span className="text-slate-600 dark:text-slate-300">({c.segment ?? "—"})</span>
            </span>
          </label>
        ))}
        {candidates.length === 0 && <p className="text-sm text-slate-600 dark:text-slate-300">All customers are already members.</p>}
      </div>
      <button
        type="submit"
        disabled={pending}
        className="rounded-md bg-slate-900 dark:bg-slate-200 px-4 py-2 text-sm font-medium text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-300 disabled:opacity-60"
      >
        {pending ? "Adding…" : "Add selected"}
      </button>
      {state?.success && <span className="ml-3 text-xs text-green-600 dark:text-green-400">{state.success}</span>}
      {state?.error && <span className="ml-3 text-xs text-red-600 dark:text-red-400">{state.error}</span>}
    </form>
  );
}
