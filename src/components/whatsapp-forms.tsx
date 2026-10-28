"use client";

import { useActionState } from "react";
import { cancelBatchAction, generateTodaysFileAction, markBatchSentAction, removeBatchItemAction, type WhatsappState } from "@/lib/actions/whatsapp";

const field = "rounded-md border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-700 px-2 py-1.5 text-sm text-slate-900 dark:text-slate-100";
const save = "rounded-md bg-slate-900 dark:bg-slate-200 px-3 py-1.5 text-sm font-medium text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-300 disabled:opacity-60";
const plain = "rounded-md border border-slate-300 dark:border-slate-600 px-3 py-1.5 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-60";

function Message({ state }: { state: WhatsappState }) {
  if (!state) return null;
  return state.error ? (
    <p role="alert" className="mt-1 text-xs text-red-700 dark:text-red-400">{state.error}</p>
  ) : (
    <p role="status" className="mt-1 text-xs text-green-700 dark:text-green-400">{state.success}</p>
  );
}

export function GenerateButton() {
  const [state, action, pending] = useActionState(() => generateTodaysFileAction(), undefined);
  return (
    <form action={action}>
      <button type="submit" disabled={pending} className={save}>
        {pending ? "Making the file…" : "Make today's file"}
      </button>
      <Message state={state} />
    </form>
  );
}

export function MarkSentForm({ batchId, count }: { batchId: string; count: number }) {
  const [state, action, pending] = useActionState(markBatchSentAction, undefined);
  return (
    <form action={action}>
      <input type="hidden" name="batchId" value={batchId} />
      <button type="submit" disabled={pending} className={save}>
        {pending ? "Saving…" : `Mark as sent (${count})`}
      </button>
      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Do this only after the messages have really gone out. It locks the file.</p>
      <Message state={state} />
    </form>
  );
}

export function CancelBatchForm({ batchId }: { batchId: string }) {
  const [state, action, pending] = useActionState(cancelBatchAction, undefined);
  return (
    <form action={action}>
      <input type="hidden" name="batchId" value={batchId} />
      <div className="flex flex-wrap items-center gap-2">
        <input name="note" required minLength={5} placeholder="Why is this file cancelled?" aria-label="Why is this file cancelled" className={`${field} w-64`} />
        <button type="submit" disabled={pending} className={plain}>
          {pending ? "Cancelling…" : "Cancel this file"}
        </button>
      </div>
      <Message state={state} />
    </form>
  );
}

export function RemoveRowForm({ itemId }: { itemId: string }) {
  const [state, action, pending] = useActionState(removeBatchItemAction, undefined);
  return (
    <form action={action}>
      <input type="hidden" name="itemId" value={itemId} />
      <div className="flex items-center gap-2">
        <input name="reason" required minLength={3} placeholder="Why take out?" aria-label="Why take this customer out" className={`${field} w-40`} />
        <button type="submit" disabled={pending} className={plain}>
          {pending ? "…" : "Take out"}
        </button>
      </div>
      <Message state={state} />
    </form>
  );
}
