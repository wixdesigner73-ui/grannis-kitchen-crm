"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";

type Issue = { severity: "ERROR" | "WARNING"; code: string; message: string; rowNumber?: number };
type Requires = { createdByConfirmation: boolean; emptyDayConfirmation: boolean; forceWindow: boolean };
type LegacyRow = { legacyOrderId: string; customerName?: string; phone?: string; total?: number; orderDate?: string; invoices?: string[]; kind?: string; nearMisses?: string[] };
type ImpactRow = { phone: string; name: string | null; isNewCustomer: boolean; before: { totalOrders: number; lifetimeValue: number } | null; after: { totalOrders: number; lifetimeValue: number }; changed: string[] };
type Summary = {
  created: number; updated: number; unchanged: number; conflicts: number; heldInvalidPhone: number; heldUnknownSource: number; heldPhoneClash: number;
  testRows: number; replacements: number; staleStatus: number;
  newUsernames: { username: string; displayName: string; rows: number }[];
  unmappedStatusWords: { word: string; rows: number }[];
  totalChanges: { invoiceNo: string; from: number; to: number }[];
};
type Preview = {
  status: "READY" | "REJECTED" | "NEEDS_CONFIRMATION" | "ALREADY_LOADED";
  message?: string;
  uploadId?: string;
  issues?: Issue[];
  issueCount?: number;
  requires?: Requires;
  expectedDay?: string | null;
  expectedWindow?: { fromKey: string; toKey: string } | null;
  daysFound?: string[];
  planHash?: string;
  forced?: { day: string; reason: string } | null;
  summary?: Summary;
  impact?: { customersTouched: number; newCustomers: number; changedCustomers: number; unchangedCustomers: number; biggest: ImpactRow[] };
  newCustomers?: number;
  held?: { invoiceNo: string; code: string; reason: string; rowNumber: number }[];
  conflicts?: { invoiceNo: string; message: string }[];
  adoption?: { adopt: number; supersede: number; ambiguous: LegacyRow[]; unmatched: LegacyRow[]; ambiguousCount: number; unmatchedCount: number };
};

export type UploadDefaults = { dailyDay: string; weeklyEnd: string; maxMb: number; maxRows: number };

const money = (n: number) => `Rs ${Math.round(n).toLocaleString("en-US")}`;
const when = (iso?: string) => (iso ? new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Karachi", dateStyle: "medium" }).format(new Date(iso)) : "");
const input = "mt-1 w-full rounded-md border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-700 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-2 focus:outline-offset-1 focus:outline-slate-500";
const card = "rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-4 shadow-sm";
const button = "rounded-md bg-slate-900 dark:bg-slate-200 px-4 py-2 text-sm font-medium text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-300 disabled:opacity-60";
const buttonPlain = "rounded-md border border-slate-300 dark:border-slate-600 px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-60";

function Count({ label, value, tone }: { label: string; value: number; tone?: "warn" }) {
  return (
    <div className="rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2">
      <div className={`text-lg font-semibold ${tone === "warn" && value > 0 ? "text-amber-700 dark:text-amber-400" : "text-slate-900 dark:text-slate-100"}`}>{value.toLocaleString("en-US")}</div>
      <div className="text-xs text-slate-600 dark:text-slate-300">{label}</div>
    </div>
  );
}

function IssueList({ issues, total }: { issues: Issue[]; total?: number }) {
  if (issues.length === 0) return null;
  const shown = issues.slice(0, 25);
  return (
    <div>
      <ul className="space-y-1 text-sm">
        {shown.map((issue, i) => (
          <li key={i} className={issue.severity === "ERROR" ? "text-red-700 dark:text-red-400" : "text-amber-800 dark:text-amber-300"}>
            {issue.severity === "ERROR" ? "Problem: " : "Note: "}
            {issue.rowNumber ? `row ${issue.rowNumber}: ` : ""}
            {issue.message}
          </li>
        ))}
      </ul>
      {(total ?? issues.length) > shown.length && <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">…and {(total ?? issues.length) - shown.length} more.</p>}
    </div>
  );
}

function LegacyTable({ title, rows, total, hint }: { title: string; rows: LegacyRow[]; total: number; hint: string }) {
  if (total === 0) return null;
  return (
    <div className="space-y-1">
      <h4 className="text-sm font-medium text-slate-900 dark:text-slate-100">
        {title} ({total})
      </h4>
      <p className="text-xs text-slate-600 dark:text-slate-300">{hint}</p>
      <div className="overflow-x-auto">
        <table className="min-w-full text-left text-xs text-slate-700 dark:text-slate-200">
          <thead>
            <tr className="border-b border-slate-200 dark:border-slate-700">
              <th className="py-1 pr-3">Customer</th>
              <th className="py-1 pr-3">Date</th>
              <th className="py-1 pr-3">Total</th>
              <th className="py-1 pr-3">Kind</th>
              <th className="py-1">Possible etaps invoices</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.legacyOrderId} className="border-b border-slate-100 dark:border-slate-700/50">
                <td className="py-1 pr-3">{r.customerName || r.phone}</td>
                <td className="py-1 pr-3">{when(r.orderDate)}</td>
                <td className="py-1 pr-3">{r.total !== undefined ? money(r.total) : ""}</td>
                <td className="py-1 pr-3">{r.kind === "CALL_CREATED" ? "Agent's call outcome" : r.kind === "IMPORTED" ? "Imported" : ""}</td>
                <td className="py-1">{(r.invoices ?? r.nearMisses ?? []).join(", ") || "none"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {total > rows.length && <p className="text-xs text-slate-500 dark:text-slate-400">Showing the first {rows.length}.</p>}
    </div>
  );
}

export function EtapsUploadForm({ defaults, canForce }: { defaults: UploadDefaults; canForce: boolean }) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState<"DAILY" | "WEEKLY">("DAILY");
  const [day, setDay] = useState(defaults.dailyDay);
  const [file, setFile] = useState<File | null>(null);
  const [emptyTick, setEmptyTick] = useState(false);
  const [createdByTick, setCreatedByTick] = useState(false);
  const [forceDay, setForceDay] = useState("");
  const [forceReason, setForceReason] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState<"" | "check" | "save">("");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState<{ uploadId: string; summary: Summary } | null>(null);

  const reset = () => {
    setPreview(null);
    setSaved(null);
    setError("");
    setCreatedByTick(false);
  };

  const body = (extra: Record<string, string> = {}) => {
    const form = new FormData();
    form.set("file", file!);
    form.set("kind", kind);
    form.set("chosenDay", day);
    if (emptyTick) form.set("confirmedEmpty", "1");
    if (forceDay) form.set("forceDay", forceDay);
    if (forceReason) form.set("forceReason", forceReason);
    for (const [k, v] of Object.entries(extra)) form.set(k, v);
    return form;
  };

  async function send(path: string, form: FormData) {
    const res = await fetch(path, { method: "POST", body: form });
    let json: Record<string, unknown> = {};
    try {
      json = await res.json();
    } catch {
      /* no json */
    }
    return { ok: res.ok, status: res.status, json };
  }

  async function check() {
    if (!file) return;
    setBusy("check");
    setError("");
    setSaved(null);
    try {
      const r = await send("/api/etaps/preview", body());
      if (!r.ok) {
        setPreview(null);
        setError(typeof r.json.error === "string" ? r.json.error : `The check failed (${r.status}).`);
      } else {
        setPreview(r.json as unknown as Preview);
      }
    } catch {
      setError("The check could not be completed. Check your connection and try again.");
    } finally {
      setBusy("");
    }
  }

  async function save() {
    if (!file || !preview?.planHash) return;
    setBusy("save");
    setError("");
    try {
      const r = await send("/api/etaps/upload", body({ planHash: preview.planHash, ...(createdByTick ? { createdByConfirmed: "1" } : {}) }));
      if (r.ok && r.json.status === "APPLIED") {
        setSaved({ uploadId: String(r.json.uploadId), summary: r.json.summary as Summary });
        setPreview(null);
        setFile(null);
        if (fileRef.current) fileRef.current.value = "";
        router.refresh();
      } else if (r.ok && r.json.status === "ALREADY_LOADED") {
        setPreview({ status: "ALREADY_LOADED", message: String(r.json.message), uploadId: String(r.json.uploadId) });
      } else if (r.status === 409) {
        setPreview(null);
        setError("The data changed since the check, so nothing was saved. Check the file again.");
      } else {
        setError(typeof r.json.error === "string" ? r.json.error : "Nothing was saved. Check the file again and read the notes.");
        if (Array.isArray(r.json.issues)) setPreview((p) => (p ? { ...p, issues: r.json.issues as Issue[] } : p));
      }
    } catch {
      setError("The upload could not be completed, and nothing was saved. Try again.");
    } finally {
      setBusy("");
    }
  }

  const needsTick = preview?.requires?.createdByConfirmation && !createdByTick;
  const impact = preview?.impact;
  const summary = preview?.summary;

  return (
    <div className="space-y-4">
      <div className={`${card} space-y-3`}>
        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Upload an etaps report</h2>
        <p className="text-sm text-slate-600 dark:text-slate-300">
          Choose the report and the file. Nothing is saved until you have read the check and confirmed. Files up to {defaults.maxMb} MB and {defaults.maxRows.toLocaleString("en-US")} rows.
        </p>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
            Report
            <select
              value={kind}
              onChange={(e) => {
                const next = e.target.value as "DAILY" | "WEEKLY";
                setKind(next);
                setDay(next === "DAILY" ? defaults.dailyDay : defaults.weeklyEnd);
                reset();
              }}
              className={input}
            >
              <option value="DAILY">Daily (one day, or the etaps export since the last one)</option>
              <option value="WEEKLY">Weekly status (30 days)</option>
            </select>
          </label>
          <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
            {kind === "DAILY" ? "Day the file should cover" : "Last day of the 30 days"}
            <input
              type="date"
              value={day}
              onChange={(e) => {
                setDay(e.target.value);
                reset();
              }}
              className={input}
            />
            <span className="mt-1 block font-normal text-slate-500 dark:text-slate-400">
              {kind === "DAILY" ? "Normally yesterday." : "Normally the last Sunday."} The order dates inside the file are checked against this day, not the file name.
            </span>
          </label>
          <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
            File (.xlsx or .csv)
            <input
              ref={fileRef}
              type="file"
              accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
              onChange={(e) => {
                setFile(e.target.files?.[0] ?? null);
                reset();
              }}
              className={input}
            />
          </label>
        </div>
        <div className="flex items-center gap-3">
          <button type="button" onClick={check} disabled={!file || !day || busy !== ""} className={button}>
            {busy === "check" ? "Checking…" : preview ? "Check again" : "Check file"}
          </button>
          {error && <p className="text-sm text-red-700 dark:text-red-400">{error}</p>}
        </div>
      </div>

      {saved && (
        <div className={`${card} border-green-300 dark:border-green-700`}>
          <h3 className="text-base font-semibold text-green-800 dark:text-green-300">Saved</h3>
          <p className="mt-1 text-sm text-slate-700 dark:text-slate-200">
            {saved.summary.created} orders created, {saved.summary.updated} updated, {saved.summary.unchanged} unchanged;{" "}
            {saved.summary.heldInvalidPhone + saved.summary.heldUnknownSource + saved.summary.heldPhoneClash} held for review, {saved.summary.testRows} test rows ignored.{" "}
            <Link href={`/admin/uploads/${saved.uploadId}`} className="underline">
              Open the upload record
            </Link>
          </p>
        </div>
      )}

      {preview?.status === "ALREADY_LOADED" && (
        <div className={card}>
          <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">Already loaded</h3>
          <p className="mt-1 text-sm text-slate-700 dark:text-slate-200">
            This exact file was loaded before, so nothing will change.{" "}
            {preview.uploadId && (
              <Link href={`/admin/uploads/${preview.uploadId}`} className="underline">
                Open that upload
              </Link>
            )}
          </p>
        </div>
      )}

      {preview && (preview.status === "REJECTED" || preview.status === "NEEDS_CONFIRMATION") && (
        <div className={`${card} space-y-3 border-red-300 dark:border-red-700`}>
          <h3 className="text-base font-semibold text-red-800 dark:text-red-300">{preview.status === "NEEDS_CONFIRMATION" ? "Please confirm" : "This file was not accepted"}</h3>
          <IssueList issues={preview.issues ?? []} />
          {preview.daysFound && preview.daysFound.length > 0 && <p className="text-sm text-slate-700 dark:text-slate-200">Order dates found in the file: {preview.daysFound.length === 1 ? preview.daysFound[0] : `${preview.daysFound[0]} to ${preview.daysFound[preview.daysFound.length - 1]} (${preview.daysFound.length} days)`}.</p>}
          {preview.requires?.emptyDayConfirmation && (
            <label className="flex items-start gap-2 text-sm text-slate-800 dark:text-slate-100">
              <input type="checkbox" checked={emptyTick} onChange={(e) => setEmptyTick(e.target.checked)} className="mt-1" />
              This day really had no orders.
            </label>
          )}
          {preview.requires?.forceWindow && canForce && (
            <div className="space-y-2 rounded-lg border border-amber-300 dark:border-amber-700 p-3">
              <p className="text-sm font-medium text-slate-900 dark:text-slate-100">Owner only: accept this file anyway</p>
              <p className="text-xs text-slate-600 dark:text-slate-300">Type the expected day shown above ({preview.expectedDay ?? preview.expectedWindow?.toKey}) and write why. This is saved on the upload and in the audit log.</p>
              <input type="text" value={forceDay} onChange={(e) => setForceDay(e.target.value.trim())} placeholder="YYYY-MM-DD" className={input} aria-label="Expected day, typed to confirm" />
              <textarea value={forceReason} onChange={(e) => setForceReason(e.target.value)} rows={2} placeholder="Reason (at least 10 characters)" className={input} aria-label="Reason for accepting this file" />
            </div>
          )}
          {preview.requires?.forceWindow && !canForce && <p className="text-sm text-slate-700 dark:text-slate-200">Only the Owner can accept a file for a different day. Pick the right day above, or ask the Owner.</p>}
          {(preview.requires?.emptyDayConfirmation || (preview.requires?.forceWindow && canForce)) && (
            <button type="button" onClick={check} disabled={busy !== ""} className={buttonPlain}>
              {busy === "check" ? "Checking…" : "Check again"}
            </button>
          )}
        </div>
      )}

      {preview?.status === "READY" && summary && (
        <div className={`${card} space-y-5`}>
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">Check result: nothing is saved yet</h3>
            <p className="mt-1 text-sm text-slate-700 dark:text-slate-200">
              {preview.expectedWindow ? `Expected: orders from ${preview.expectedWindow.fromKey} to ${preview.expectedWindow.toKey}.` : `Expected day: ${preview.expectedDay}.`} Order dates found: {preview.daysFound?.length ? `${preview.daysFound[0]} to ${preview.daysFound[preview.daysFound.length - 1]}` : "none"}.
            </p>
            {preview.forced && <p className="mt-1 text-sm text-amber-800 dark:text-amber-300">Owner override: “{preview.forced.reason}”</p>}
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6">
            <Count label="New orders" value={summary.created} />
            <Count label="Orders updated" value={summary.updated} />
            <Count label="Unchanged" value={summary.unchanged} />
            <Count label="New customers" value={preview.newCustomers ?? 0} />
            <Count label="Held for review" value={summary.heldInvalidPhone + summary.heldUnknownSource + summary.heldPhoneClash} tone="warn" />
            <Count label="Test rows ignored" value={summary.testRows} />
            <Count label="Replacements" value={summary.replacements} />
            <Count label="Conflicts (not applied)" value={summary.conflicts} tone="warn" />
            <Count label="Old statuses ignored" value={summary.staleStatus} />
            <Count label="Totals changed" value={summary.totalChanges.length} tone="warn" />
          </div>

          {(preview.issues?.length ?? 0) > 0 && (
            <div>
              <h4 className="text-sm font-medium text-slate-900 dark:text-slate-100">Notes about the file</h4>
              <IssueList issues={preview.issues ?? []} total={preview.issueCount} />
            </div>
          )}

          {summary.newUsernames.length > 0 && (
            <div>
              <h4 className="text-sm font-medium text-slate-900 dark:text-slate-100">New “Created By” names ({summary.newUsernames.length})</h4>
              <p className="text-xs text-slate-600 dark:text-slate-300">They are added as unassigned. Orders from them that are not website orders stay held until someone says who they are.</p>
              <p className="text-sm text-slate-700 dark:text-slate-200">{summary.newUsernames.map((u) => `${u.displayName} (${u.rows})`).join(", ")}</p>
            </div>
          )}

          {summary.unmappedStatusWords.length > 0 && (
            <div>
              <h4 className="text-sm font-medium text-slate-900 dark:text-slate-100">Status words the CRM does not know ({summary.unmappedStatusWords.length})</h4>
              <p className="text-xs text-slate-600 dark:text-slate-300">Those orders are saved as “unknown status” and are never guessed.</p>
              <p className="text-sm text-slate-700 dark:text-slate-200">{summary.unmappedStatusWords.map((w) => `“${w.word}” (${w.rows})`).join(", ")}</p>
            </div>
          )}

          {summary.totalChanges.length > 0 && (
            <div>
              <h4 className="text-sm font-medium text-slate-900 dark:text-slate-100">Orders whose total changed in etaps ({summary.totalChanges.length})</h4>
              <p className="text-xs text-slate-600 dark:text-slate-300">The stored total is updated; the old and new totals are kept in the upload record.</p>
              <ul className="text-sm text-slate-700 dark:text-slate-200">
                {summary.totalChanges.slice(0, 20).map((c) => (
                  <li key={c.invoiceNo}>
                    {c.invoiceNo}: {money(c.from)} → {money(c.to)}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {(preview.held?.length ?? 0) > 0 && (
            <div>
              <h4 className="text-sm font-medium text-slate-900 dark:text-slate-100">Held for review</h4>
              <ul className="text-sm text-slate-700 dark:text-slate-200">
                {preview.held!.slice(0, 15).map((h) => (
                  <li key={h.invoiceNo + h.rowNumber}>
                    Row {h.rowNumber}, {h.invoiceNo}: {h.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {preview.adoption && (preview.adoption.adopt > 0 || preview.adoption.supersede > 0 || preview.adoption.ambiguousCount > 0 || preview.adoption.unmatchedCount > 0) && (
            <div className="space-y-3">
              <h4 className="text-sm font-medium text-slate-900 dark:text-slate-100">Older orders (without an invoice number)</h4>
              <p className="text-sm text-slate-700 dark:text-slate-200">
                {preview.adoption.adopt} will take their etaps invoice number; {preview.adoption.supersede} will be marked as replaced by the etaps order (they are kept, never deleted). Only exact matches are applied: same customer, same day, same total.
              </p>
              <LegacyTable title="Could be more than one order" rows={preview.adoption.ambiguous} total={preview.adoption.ambiguousCount} hint="Left untouched. Nothing is applied for these." />
              <LegacyTable title="No exact match found" rows={preview.adoption.unmatched} total={preview.adoption.unmatchedCount} hint="Left untouched and listed here so you can confirm them. “Possible” invoices are close but not exact." />
            </div>
          )}

          {impact && (
            <div className="space-y-2">
              <h4 className="text-sm font-medium text-slate-900 dark:text-slate-100">Effect on customers’ saved totals</h4>
              <p className="text-sm text-slate-700 dark:text-slate-200">
                {impact.changedCustomers.toLocaleString("en-US")} existing customers’ totals will change, {impact.newCustomers.toLocaleString("en-US")} customers are new, {impact.unchangedCustomers.toLocaleString("en-US")} are touched but stay the same.
              </p>
              {impact.biggest.length > 0 && (
                <div className="overflow-x-auto">
                  <table className="min-w-full text-left text-xs text-slate-700 dark:text-slate-200">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-700">
                        <th className="py-1 pr-3">Biggest changes</th>
                        <th className="py-1 pr-3">Orders</th>
                        <th className="py-1 pr-3">Lifetime value</th>
                        <th className="py-1">What changes</th>
                      </tr>
                    </thead>
                    <tbody>
                      {impact.biggest.map((r) => (
                        <tr key={r.phone} className="border-b border-slate-100 dark:border-slate-700/50">
                          <td className="py-1 pr-3">{r.name ?? r.phone}</td>
                          <td className="py-1 pr-3">
                            {r.before?.totalOrders} → {r.after.totalOrders}
                          </td>
                          <td className="py-1 pr-3">
                            {r.before ? money(r.before.lifetimeValue) : ""} → {money(r.after.lifetimeValue)}
                          </td>
                          <td className="py-1">{r.changed.join(", ")}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {preview.requires?.createdByConfirmation && (
            <label className="flex items-start gap-2 rounded-lg border border-amber-300 dark:border-amber-700 p-3 text-sm text-slate-800 dark:text-slate-100">
              <input type="checkbox" checked={createdByTick} onChange={(e) => setCreatedByTick(e.target.checked)} className="mt-1" />
              <span>
                This file has no “Created By” column. I understand that orders cannot be credited to a call agent, CSR or WhatsApp operator from it, and that website orders are recognised only by their invoice number. (This confirmation is saved with the upload.)
              </span>
            </label>
          )}

          <div className="flex items-center gap-3">
            <button type="button" onClick={save} disabled={busy !== "" || !!needsTick} className={button}>
              {busy === "save" ? "Saving…" : "Confirm and save"}
            </button>
            <button type="button" onClick={reset} disabled={busy !== ""} className={buttonPlain}>
              Cancel
            </button>
            {needsTick && <span className="text-xs text-slate-600 dark:text-slate-300">Tick the confirmation to continue.</span>}
          </div>
        </div>
      )}
    </div>
  );
}

export function ClearStoredFilesButton({ days }: { days: number }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function run() {
    setBusy(true);
    setMessage("");
    try {
      const res = await fetch("/api/etaps/clear-old-files", { method: "POST", body: new FormData() });
      const json = (await res.json()) as { cleared?: number; error?: string };
      setMessage(res.ok ? `Removed ${json.cleared ?? 0} stored file${json.cleared === 1 ? "" : "s"} older than ${days} days.` : (json.error ?? "That did not work."));
      router.refresh();
    } catch {
      setMessage("That did not work. Try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="flex items-center gap-3">
      <button type="button" onClick={run} disabled={busy} className={buttonPlain}>
        {busy ? "Working…" : `Remove stored files older than ${days} days`}
      </button>
      {message && <span className="text-sm text-slate-600 dark:text-slate-300">{message}</span>}
    </div>
  );
}
