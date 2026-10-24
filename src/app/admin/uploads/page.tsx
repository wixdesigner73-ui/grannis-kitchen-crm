import { notFound } from "next/navigation";
import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/dal";
import { can } from "@/lib/permissions";
import { getSettings, isSwitchOn } from "@/lib/settings/store";
import { dailyExpectedDay, weeklyExpectedWindow } from "@/lib/etaps/windows";
import { formatKarachi, karachiDateKey } from "@/lib/time";
import { dailyLateness, weeklyLateness, type Lateness } from "@/lib/etaps/lateness";
import { ClearStoredFilesButton, EtapsUploadForm } from "@/components/etaps-upload-form";

function LatenessLine({ label, l }: { label: string; l: Lateness }) {
  const tone = l.status === "LATE" ? "text-red-700 dark:text-red-400" : l.status === "DUE" || l.status === "NEVER_LOADED" ? "text-amber-800 dark:text-amber-300" : "text-green-700 dark:text-green-400";
  const text =
    l.status === "NEVER_LOADED"
      ? "none loaded yet"
      : l.status === "ON_TIME"
        ? `loaded up to ${l.lastLoaded}, nothing missing`
        : `${l.status === "LATE" ? "LATE" : "due"}: loaded up to ${l.lastLoaded}, expected up to ${l.expected}${l.missing.length > 0 ? ` (missing ${l.missing.join(", ")})` : ""}`;
  return (
    <p className={`text-sm ${tone}`}>
      <span className="font-medium">{label}:</span> {text}
    </p>
  );
}

// Etaps report uploads: check a file, read what saving would do, confirm. Owner and Manager only, and only
// while the ledger switch is ON (otherwise this page does not exist). The server routes it talks to repeat
// every check (src/lib/etaps/upload-request.ts); hiding things here is not what protects them.
export default async function UploadsPage() {
  const session = await requirePermission("reports.upload");
  if (!(await isSwitchOn("LEDGER_MODE", prisma))) notFound();

  const settings = await getSettings(["UPLOAD_MAX_MB", "UPLOAD_MAX_ROWS", "UPLOAD_RAW_RETENTION_DAYS", "LATE_REPORT_ALERT_TIME"], prisma);
  const now = new Date();

  // is a report late? the last daily day and the last day of the last weekly window that were loaded
  const [lastDaily, lastWeekly, heldCount, unknownWordCount] = await Promise.all([
    prisma.reportUpload.findFirst({ where: { kind: "DAILY" }, orderBy: { expectedFrom: "desc" }, select: { expectedFrom: true } }),
    prisma.reportUpload.findFirst({ where: { kind: "WEEKLY" }, orderBy: { expectedTo: "desc" }, select: { expectedTo: true } }),
    prisma.heldOrderRow.count({ where: { resolvedAt: null } }),
    prisma
      .$queryRaw<{ n: bigint }[]>`SELECT count(DISTINCT lower(regexp_replace(btrim("statusRaw"), '[[:space:]]+', ' ', 'g'))) AS n FROM "Order" WHERE "invoiceNo" IS NOT NULL AND "state" = 'UNMAPPED' AND "statusRaw" IS NOT NULL AND btrim("statusRaw") <> ''`
      .then((r) => Number(r[0]?.n ?? 0)),
  ]);
  const alertTime = settings.LATE_REPORT_ALERT_TIME as string;
  const daily = dailyLateness(lastDaily ? karachiDateKey(lastDaily.expectedFrom) : null, now, alertTime);
  const weekly = weeklyLateness(lastWeekly ? karachiDateKey(new Date(lastWeekly.expectedTo.getTime() - 60_000)) : null, now, alertTime);
  const uploads = await prisma.reportUpload.findMany({
    orderBy: { uploadedAt: "desc" },
    take: 50,
    select: {
      id: true, kind: true, status: true, filename: true, uploadedAt: true, uploadedById: true, rowCount: true, createdCount: true, updatedCount: true,
      unchangedCount: true, heldRows: true, testRows: true, rejectedRows: true, forcedById: true, createdByConfirmedById: true,
    },
  });
  const ids = uploads.map((u) => u.id);
  const withFile = new Set((await prisma.reportUpload.findMany({ where: { id: { in: ids }, NOT: { raw: null } }, select: { id: true } })).map((u) => u.id));
  const people = await prisma.user.findMany({ where: { id: { in: [...new Set(uploads.map((u) => u.uploadedById).filter((x): x is string => !!x))] } }, select: { id: true, name: true } });
  const nameOf = new Map(people.map((p) => [p.id, p.name]));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900 dark:text-slate-100">Etaps uploads</h1>
        <p className="mt-1 max-w-3xl text-sm text-slate-600 dark:text-slate-300">
          Upload the daily and weekly etaps reports. Each file is checked first and nothing is saved until you confirm. The same file is never loaded twice. Every upload, override and confirmation is recorded.
        </p>
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-4 shadow-sm space-y-1">
        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Are the reports up to date?</h2>
        <LatenessLine label="Daily report" l={daily} />
        <LatenessLine label="Weekly report" l={weekly} />
        <p className="pt-1 text-sm text-slate-700 dark:text-slate-200">
          <Link href="/admin/uploads/held" className="underline">
            Held orders, names and status words
          </Link>{" "}
          — {heldCount} held order{heldCount === 1 ? "" : "s"} waiting, {unknownWordCount} unknown status word{unknownWordCount === 1 ? "" : "s"}.
        </p>
      </div>

      <EtapsUploadForm
        canForce={can(session.user.effectiveRole, "reports.forceWindow")}
        defaults={{
          dailyDay: dailyExpectedDay(now),
          weeklyEnd: weeklyExpectedWindow(now).toKey,
          maxMb: settings.UPLOAD_MAX_MB as number,
          maxRows: settings.UPLOAD_MAX_ROWS as number,
        }}
      />

      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Upload history</h2>
          <ClearStoredFilesButton days={settings.UPLOAD_RAW_RETENTION_DAYS as number} />
        </div>
        {uploads.length === 0 ? (
          <p className="text-sm text-slate-600 dark:text-slate-300">No files have been uploaded yet.</p>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800">
            <table className="min-w-full text-left text-sm text-slate-700 dark:text-slate-200">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-700 text-xs text-slate-500 dark:text-slate-400">
                  <th className="px-3 py-2">When (Karachi)</th>
                  <th className="px-3 py-2">Report</th>
                  <th className="px-3 py-2">File</th>
                  <th className="px-3 py-2">Rows</th>
                  <th className="px-3 py-2">New / updated / same</th>
                  <th className="px-3 py-2">Held / test</th>
                  <th className="px-3 py-2">By</th>
                  <th className="px-3 py-2">Notes</th>
                </tr>
              </thead>
              <tbody>
                {uploads.map((u) => (
                  <tr key={u.id} className="border-b border-slate-100 dark:border-slate-700/50">
                    <td className="px-3 py-2">
                      <Link href={`/admin/uploads/${u.id}`} className="underline">
                        {formatKarachi(u.uploadedAt)}
                      </Link>
                    </td>
                    <td className="px-3 py-2">{u.kind === "DAILY" ? "Daily" : "Weekly"}</td>
                    <td className="px-3 py-2">{u.filename}</td>
                    <td className="px-3 py-2">{u.rowCount.toLocaleString("en-US")}</td>
                    <td className="px-3 py-2">
                      {u.createdCount} / {u.updatedCount} / {u.unchangedCount}
                    </td>
                    <td className="px-3 py-2">
                      {u.heldRows} / {u.testRows}
                    </td>
                    <td className="px-3 py-2">{(u.uploadedById && nameOf.get(u.uploadedById)) || ""}</td>
                    <td className="px-3 py-2 text-xs">
                      {u.status === "ACCEPTED_WITH_WARNINGS" ? "with notes" : "clean"}
                      {u.forcedById ? " · day overridden by the Owner" : ""}
                      {u.createdByConfirmedById ? " · no Created By, confirmed" : ""}
                      {withFile.has(u.id) ? "" : " · stored file removed"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
