import type { CreditResult } from "@/lib/whatsapp/credit";

const pct = (n: number | null) => (n === null ? "—" : `${n}%`);

// What a sent file earned, with the never-messaged control group shown separately so the real effect can be read.
export function ResultsPanel({ results, creditDays }: { results: CreditResult; creditDays: number }) {
  const cell = "rounded-lg border border-slate-200 dark:border-slate-700 p-3";
  const big = "text-xl font-semibold text-slate-900 dark:text-slate-100";
  const small = "text-xs text-slate-500 dark:text-slate-400";
  return (
    <section aria-label="Results" className="space-y-3">
      <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Results (orders within {creditDays} days of sending)</h2>
      <div className="grid gap-3 sm:grid-cols-4">
        <div className={cell}>
          <p className={big}>{results.messaged}</p>
          <p className={small}>messaged</p>
        </div>
        <div className={cell}>
          <p className={big}>{results.creditedOrders}</p>
          <p className={small}>orders credited to WhatsApp</p>
        </div>
        <div className={cell}>
          <p className={big}>{pct(results.conversionPct)}</p>
          <p className={small}>
            conversion ({results.converted} of {results.messaged} customers)
          </p>
        </div>
        <div className={cell}>
          <p className={big}>{Math.round(results.revenue).toLocaleString("en-PK")}</p>
          <p className={small}>PKR revenue</p>
        </div>
      </div>
      <div className={cell}>
        <p className="text-sm text-slate-800 dark:text-slate-100">
          Never-messaged control group: {results.control.customers} customers, {results.control.converted} ordered ({pct(results.control.conversionPct)}). The difference from the messaged customers is the real effect of the messages.
        </p>
        {results.alsoCalledOrders > 0 && (
          <p className={`mt-1 ${small}`}>{results.alsoCalledOrders} more orders from messaged customers were agent call sales, so they are not counted as WhatsApp.</p>
        )}
      </div>
    </section>
  );
}
