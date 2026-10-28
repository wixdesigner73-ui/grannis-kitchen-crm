import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/dal";
import { can } from "@/lib/permissions";
import { getSetting, isSwitchOn } from "@/lib/settings/store";
import { dbDateToDateKey, formatKarachi } from "@/lib/time";
import { isValidId } from "@/lib/validation";
import { batchResults } from "@/lib/whatsapp/db";
import type { MessageFields } from "@/lib/whatsapp/layout";
import { CancelBatchForm, MarkSentForm, RemoveRowForm } from "@/components/whatsapp-forms";
import { ResultsPanel } from "@/components/whatsapp-results";

// One daily file: download it, take customers out before sending, mark it as sent, and (once sent) see its results.
export const dynamic = "force-dynamic";

export default async function BatchPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ notice?: string; n?: string }> }) {
  const session = await requirePermission("whatsapp.dashboard");
  if (!(await isSwitchOn("WHATSAPP_MODE", prisma))) notFound();
  const { id } = await params;
  const query = await searchParams;
  const sentCountShown = Math.max(0, Math.min(Number.parseInt(query.n ?? "0", 10) || 0, 1_000_000));
  if (!isValidId(id)) notFound();
  const batch = await prisma.whatsappBatch.findUnique({ where: { id }, include: { items: { orderBy: { position: "asc" } } } });
  if (!batch) notFound();

  const role = session.user.effectiveRole;
  const mayChange = can(role, "whatsapp.generateFile") && batch.status === "GENERATED";
  const maySend = can(role, "whatsapp.markSent") && batch.status === "GENERATED";
  const inFile = batch.items.filter((i) => !i.isControl && !i.removedAt);
  const removed = batch.items.filter((i) => !i.isControl && i.removedAt);
  const creditDays = (await getSetting("WHATSAPP_CREDIT_DAYS", prisma)) as number;
  const results = batch.status === "SENT" && batch.sentAt ? await batchResults(prisma, { id: batch.id, sentAt: batch.sentAt }, creditDays) : null;
  const day = dbDateToDateKey(batch.forDate);
  const card = "rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-4 shadow-sm space-y-3";
  const th = "py-1 pr-4 text-xs font-medium text-slate-500 dark:text-slate-400";
  const td = "py-2 pr-4 align-top text-sm text-slate-700 dark:text-slate-200";

  return (
    <div className="space-y-6">
      <div>
        <Link href="/whatsapp" className="text-sm text-slate-600 dark:text-slate-300 underline">
          ← WhatsApp
        </Link>
        <h1 className="mt-1 text-2xl font-semibold text-slate-900 dark:text-slate-100">File for {day}</h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
          {batch.status === "GENERATED" && "Made, not sent yet."}
          {batch.status === "SENT" && `Sent ${batch.sentAt ? formatKarachi(batch.sentAt) : ""}. This file is locked.`}
          {batch.status === "CANCELLED" && `Cancelled${batch.cancelNote ? `: ${batch.cancelNote}` : ""}.`}{" "}
          {inFile.length} customers to message{batch.controlCount > 0 ? `; ${batch.controlCount} more are held back as the never-messaged control group and are not in the file` : ""}.
        </p>
      </div>

      {query.notice === "sent" && (
        <p role="status" className="rounded-lg border border-green-300 dark:border-green-700 bg-green-50 dark:bg-green-900/20 px-4 py-2 text-sm text-green-900 dark:text-green-200">
          Marked as sent ({sentCountShown} customers). Orders in the next {creditDays} days are credited to WhatsApp.
        </p>
      )}

      {batch.status !== "CANCELLED" && (
        <section className={card} aria-label="Actions">
          <div className="flex flex-wrap items-start gap-6">
            <a href={`/api/whatsapp/batches/${batch.id}/file`} className="rounded-md bg-slate-900 dark:bg-slate-200 px-3 py-1.5 text-sm font-medium text-white dark:text-slate-900">
              Download the file ({batch.fileFormat})
            </a>
            {maySend && <MarkSentForm batchId={batch.id} count={inFile.length} />}
          </div>
          {mayChange && <CancelBatchForm batchId={batch.id} />}
        </section>
      )}

      {results && <ResultsPanel results={results} creditDays={creditDays} />}

      <section className={card} aria-label="Customers in the file">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Customers in the file</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead>
              <tr>
                <th className={th}>#</th>
                <th className={th}>Name</th>
                <th className={th}>Phone</th>
                <th className={th}>Due since</th>
                <th className={th}>Last product</th>
                {mayChange && <th className={th}>Take out</th>}
              </tr>
            </thead>
            <tbody>
              {inFile.map((item, index) => {
                const f = item.fields as unknown as MessageFields;
                return (
                  <tr key={item.id} className="border-t border-slate-100 dark:border-slate-700">
                    <td className={td}>{index + 1}</td>
                    <td className={td}>{f.fullName}</td>
                    <td className={td}>{f.phoneLocal}</td>
                    <td className={td}>{f.dueOn ?? "—"}</td>
                    <td className={td}>{f.lastProduct ?? "—"}</td>
                    {mayChange && (
                      <td className={td}>
                        <RemoveRowForm itemId={item.id} />
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {inFile.length === 0 && <p className="text-sm text-slate-600 dark:text-slate-300">Nobody is in this file.</p>}
      </section>

      {removed.length > 0 && (
        <section className={card} aria-label="Taken out">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Taken out before sending</h2>
          <ul className="space-y-1 text-sm text-slate-700 dark:text-slate-200">
            {removed.map((item) => (
              <li key={item.id}>
                {(item.fields as unknown as MessageFields).fullName}: {item.removeReason}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
