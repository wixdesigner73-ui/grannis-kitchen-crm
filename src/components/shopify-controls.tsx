"use client";

import { useState, useTransition } from "react";
import { triggerManualSync, disconnectShopify } from "@/lib/actions/shopify";

export function ConnectShopifyForm() {
  const [shop, setShop] = useState("");

  return (
    <form action="/api/shopify/connect" method="get" className="flex items-center gap-2">
      <input
        name="shop"
        value={shop}
        onChange={(e) => setShop(e.target.value)}
        placeholder="your-store.myshopify.com"
        className="w-72 rounded-md border border-slate-300 dark:border-slate-600 px-3 py-2 text-sm"
        required
      />
      <button type="submit" className="rounded-md bg-slate-900 dark:bg-slate-200 px-4 py-2 text-sm font-medium text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-300">
        Connect Shopify
      </button>
    </form>
  );
}

export function SyncControls() {
  const [isPending, startTransition] = useTransition();
  const [message, setMessage] = useState<string | null>(null);

  return (
    <div className="flex items-center gap-3">
      <button
        type="button"
        disabled={isPending}
        onClick={() =>
          startTransition(async () => {
            const result = await triggerManualSync();
            setMessage(result?.success ?? result?.error ?? null);
          })
        }
        className="rounded-md bg-slate-900 dark:bg-slate-200 px-4 py-2 text-sm font-medium text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-300 disabled:opacity-60"
      >
        {isPending ? "Syncing…" : "Run manual sync"}
      </button>
      <button
        type="button"
        disabled={isPending}
        onClick={() =>
          startTransition(async () => {
            if (!confirm("Disconnect this Shopify store? Existing synced data is kept.")) return;
            const result = await disconnectShopify();
            setMessage(result?.success ?? result?.error ?? null);
          })
        }
        className="rounded-md border border-slate-300 dark:border-slate-600 px-3 py-2 text-sm hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-60"
      >
        Disconnect
      </button>
      {message && <span className="text-xs text-slate-600 dark:text-slate-300">{message}</span>}
    </div>
  );
}
