import { notFound } from "next/navigation";
import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/dal";
import { isSwitchOn } from "@/lib/settings/store";
import { formatKarachi } from "@/lib/time";

type Summary = {
  newUsernames?: { username: string; displayName: string; rows: number }[];
  unmappedStatusWords?: { word: string; rows: number }[];
  totalChanges?: { invoiceNo: string; from: number; to: number }[];
  staleStatus?: string[] | number;
  conflicts?: { invoiceNo: string; message: string }[];
  adoption?: { adopt?: number; supersede?: number; ambiguous?: unknown[]; unmatched?: unknown[] };
  impact?: { customersTouched: number; newCustomers: number; changedCustomers: number; unchangedCustomers: number; biggest: { phone: string; name: string | null; before: { totalOrders: number; lifetimeValue: number } | null; after: { totalOrders: number; lifetimeValue: number }; changed: string[] }[] };
};
type Warning = { code: string; message: string; rowNumber: number | null };

const money = (n: number) => `Rs ${Math.round(n).toLocaleString("en-US")}`;

// One upload, as it was saved: the counts, the notes, the confirmations and the totals that changed.
export default async function UploadDetailPage({ params }: { params: Promise<{ id: string }> }) {
  await requirePermission("reports.history");
  if (!(await isSwitchOn("LEDGER_MODE", prisma))) notFound();
  const { id } = await params;

  const upload = await prisma.reportUpload.findUnique({
    where: { id },
    select: {
      id: true, kind: true, status: true, filename: true, sha256: true, uploadedAt: true, uploadedById: true, expectedFrom: true, expectedTo: true, actualFrom: true, actualTo: true,
      rowCount: true, createdCount: true, updatedCount: true, unchangedCount: true, rejectedRows: true, testRows: true, heldRows: true, warnings: true, summary: true,
      forcedById: true, forcedNote: true, chosenDay: true, createdByConfirmedById: true, createdByConfirmedAt: true,
    },
  });
  if (!upload) notFound();
  const people = await prisma.user.findMany({ where: { id: { in: [upload.uploadedById, upload.forcedById, upload.createdByConfirmedById].filter((x): x is string => !!x) } }, select: { id: true, name: true } });
  const nameOf = (userId: string | null) => people.find((p) => p.id === userId)?.name ?? "";
  const hasFile = (await prisma.reportUpload.count({ where: { id, NOT: { raw: null } } })) === 1;
  const summary = (upload.summary ?? {}) as Summary;
  const warnings = (Array.isArray(upload.warnings) ? upload.warnings : []) as Warning[];

  return (
    <div className="space-y-6">
      <div>
        <Link href="/admin/uploads" className="text-sm text-slate-600 dark:text-slate-300 underline">
          ← All uploads
        </Link>
        <h1 className="mt-2 text-2xl font-semibold text-slate-900 dark:text-slate-100">
          {upload.kind === "DAILY" ? "Daily" : "Weekly"} report · {upload.filename}
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
          Uploaded {formatKarachi(upload.uploadedAt)} (Karachi) by {nameOf(upload.uploadedById) || "unknown"}. File fingerprint {upload.sha256.slice(0, 12)}…{" "}
          {hasFile ? "The original file is still stored." : "The stored copy of the file has been removed; this record stays."}
        </p>
      </div>

      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          ["Rows read", upload.rowCount], ["Orders created", upload.createdCount], ["Orders updated", upload.updatedCount], ["Unchanged", upload.unchangedCount],
          ["Rows rejected", upload.rejectedRows], ["Held for review", upload.heldRows], ["Test rows ignored", upload.testRows],
        ].map(([label, value]) => (
          <div key={String(label)} className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2">
            <dd className="text-lg font-semibold text-slate-900 dark:text-slate-100">{Number(value).toLocaleString("en-US")}</dd>
            <dt className="text-xs text-slate-600 dark:text-slate-300">{label}</dt>
          </div>
        ))}
      </dl>

      <section className="space-y-1 text-sm text-slate-700 dark:text-slate-200">
        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Days covered</h2>
        <p>
          Expected: {formatKarachi(upload.expectedFrom).slice(0, 10)} to {formatKarachi(new Date(upload.expectedTo.getTime() - 60_000)).slice(0, 10)}
          {upload.chosenDay ? ` (day chosen on screen: ${upload.chosenDay})` : ""}. Found in the file: {upload.actualFrom && upload.actualTo ? `${formatKarachi(upload.actualFrom).slice(0, 10)} to ${formatKarachi(upload.actualTo).slice(0, 10)}` : "no orders"}.
        </p>
        {upload.forcedById && (
          <p className="text-amber-800 dark:text-amber-300">
            Accepted for a different day by {nameOf(upload.forcedById)}. Reason: “{upload.forcedNote}”.
          </p>
        )}
        {upload.createdByConfirmedById && (
          <p className="text-amber-800 dark:text-amber-300">
            The file had no “Created By” column. {nameOf(upload.createdByConfirmedById)} confirmed this on {upload.createdByConfirmedAt ? formatKarachi(upload.createdByConfirmedAt) : ""}.
          </p>
        )}
      </section>

      {warnings.length > 0 && (
        <section className="space-y-1">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Notes about the file ({warnings.length})</h2>
          <ul className="space-y-1 text-sm text-amber-800 dark:text-amber-300">
            {warnings.slice(0, 50).map((w, i) => (
              <li key={i}>
                {w.rowNumber ? `Row ${w.rowNumber}: ` : ""}
                {w.message}
              </li>
            ))}
          </ul>
        </section>
      )}

      {(summary.totalChanges?.length ?? 0) > 0 && (
        <section className="space-y-1">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Totals that changed in etaps</h2>
          <ul className="text-sm text-slate-700 dark:text-slate-200">
            {summary.totalChanges!.map((c) => (
              <li key={c.invoiceNo}>
                {c.invoiceNo}: {money(c.from)} → {money(c.to)}
              </li>
            ))}
          </ul>
        </section>
      )}

      {((summary.newUsernames?.length ?? 0) > 0 || (summary.unmappedStatusWords?.length ?? 0) > 0) && (
        <section className="space-y-1 text-sm text-slate-700 dark:text-slate-200">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">New names and unknown status words</h2>
          {(summary.newUsernames?.length ?? 0) > 0 && <p>New “Created By” names: {summary.newUsernames!.map((u) => `${u.displayName} (${u.rows})`).join(", ")}.</p>}
          {(summary.unmappedStatusWords?.length ?? 0) > 0 && <p>Unknown status words: {summary.unmappedStatusWords!.map((w) => `“${w.word}” (${w.rows})`).join(", ")}.</p>}
        </section>
      )}

      {summary.adoption && (
        <section className="space-y-1 text-sm text-slate-700 dark:text-slate-200">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Older orders without an invoice number</h2>
          <p>
            {summary.adoption.adopt ?? 0} took their etaps invoice number; {summary.adoption.supersede ?? 0} were marked as replaced by the etaps order; {summary.adoption.ambiguous?.length ?? 0} were ambiguous and {summary.adoption.unmatched?.length ?? 0} had no exact match (both left untouched).
          </p>
        </section>
      )}

      {summary.impact && (
        <section className="space-y-2 text-sm text-slate-700 dark:text-slate-200">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Effect on customers’ saved totals</h2>
          <p>
            {summary.impact.changedCustomers.toLocaleString("en-US")} existing customers changed, {summary.impact.newCustomers.toLocaleString("en-US")} were new, {summary.impact.unchangedCustomers.toLocaleString("en-US")} stayed the same.
          </p>
          {summary.impact.biggest.length > 0 && (
            <ul>
              {summary.impact.biggest.map((r) => (
                <li key={r.phone}>
                  {r.name ?? r.phone}: {r.before?.totalOrders} → {r.after.totalOrders} orders, {r.before ? money(r.before.lifetimeValue) : ""} → {money(r.after.lifetimeValue)} ({r.changed.join(", ")})
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
