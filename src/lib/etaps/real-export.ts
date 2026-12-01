// The real etaps daily export (orders-YYYY-MM-DD.csv, T-HISTORY / owner message of 12 Nov 2026) is not the template layout:
// it has Order status + Shipping status + Ops status instead of one status, "Phone" instead of "Contact Number", no Created
// By, no Order Source. This turns it, row by row, into the template layout the upload already understands, using the SAME
// status table as the history import (src/lib/history/status.ts), so nothing else in the upload had to be duplicated.
// Pure. What it does with a row:
//   draft / merged / duplicate -> left out (a recent draft is remembered: that customer is paused, src/lib/history/rules.ts)
//   everything else            -> a template row whose "Order Status" is the three words joined ("final | delivered | dispatched");
//                                 the state for each joined text is returned in statusWords for the upload's status map.
// The layout is recognised by its REQUIRED columns only (Invoice, Date, Phone, Total, Order status, Shipping status, Ops status); any
// other column, including one etaps adds later, is ignored, and a leading byte-order mark on the first header is ignored.
// Two optional columns are used when present: "Created by" (mapped through the etaps username screen, like the template's Created By,
// so a manual order is credited to the call agent, CSR or WhatsApp operator) and "Shipping date" (the shipped date).
// Without Created by, website invoices (#...) are website orders; a manual invoice (YYYY/N) is a sale with channel UNKNOWN
// (counts, blocks contact, nobody credited).

import type { Grid } from "@/lib/etaps/read-grid";
import { normaliseStatusWord, type OrderState } from "@/lib/ledger/order-state";
import { normalizePhone } from "@/lib/phone";
import { parseHistoryOrderDate } from "@/lib/history/dates";
import { classifyHistoryStatus, type SkipReason } from "@/lib/history/status";

const norm = (v: unknown) => (typeof v === "string" ? v.replace(/^\uFEFF/, "").trim().replace(/\s+/g, " ").toLowerCase() : "");
const idx = (headers: readonly unknown[], name: string) => headers.findIndex((h) => norm(h) === name);

export const REAL_EXPORT_HEADERS = ["#Invoice", "Date", "Contact Number", "Total amount", "Order Status", "Order Source", "Products", "Customer name", "City", "Shipping Address", "Payment Method", "Courier"];

export type DraftSeen = { phoneE164: string; at: Date };
export type RealExportResult = {
  grid: Pick<Grid, "headers" | "dataRows">;
  statusWords: Record<string, Exclude<OrderState, "UNMAPPED">>;
  drafts: DraftSeen[]; // every draft with a usable phone and date (the caller keeps the recent ones)
  skipped: Record<SkipReason, number>;
  usesCreatedBy: boolean; // the file has a "Created by" column and it was carried through
  usesShippingDate: boolean; // the file has a "Shipping date" column and it was carried through as the shipped date
  shippingDatesUnreadable: number; // shipping dates left blank because they were not in YYYY-MM-DD HH:mm
};

const REQUIRED: readonly string[] = ["invoice", "date", "phone", "total", "order status", "shipping status", "ops status"];
const REQUIRED_LABELS: Record<string, string> = { invoice: "Invoice", date: "Date", phone: "Phone", total: "Total", "order status": "Order status", "shipping status": "Shipping status", "ops status": "Ops status" };

export function isRealExport(headers: readonly unknown[]): boolean {
  return REQUIRED.every((n) => idx(headers, n) >= 0);
}

// Says which layout a file looks like, for the message shown when a file is refused. Only header names, never values.
export type LayoutGuess = { layout: "ETAPS_EXPORT" | "TEMPLATE" | "UNKNOWN"; missingForExport: string[]; headersFound: string[] };
export function describeLayout(headers: readonly unknown[]): LayoutGuess {
  const headersFound = headers.map((h) => (typeof h === "string" ? h.replace(/^\uFEFF/, "").trim() : "")).filter((h) => h !== "");
  const missingForExport = REQUIRED.filter((n) => idx(headers, n) < 0).map((n) => REQUIRED_LABELS[n]);
  if (missingForExport.length === 0) return { layout: "ETAPS_EXPORT", missingForExport, headersFound };
  const exportSignature = idx(headers, "shipping status") >= 0 || idx(headers, "ops status") >= 0;
  const templateSignature = ["contact number", "total amount", "order source"].some((n) => idx(headers, n) >= 0);
  return { layout: exportSignature ? "ETAPS_EXPORT" : templateSignature ? "TEMPLATE" : "UNKNOWN", missingForExport, headersFound };
}

const pad = (n: number) => String(n).padStart(2, "0");
// the template wants month first: MM/DD/YYYY HH:mm (Karachi wall clock)
function templateDate(text: string, date: Date): string {
  const k = new Date(date.getTime() + 5 * 3_600_000);
  return `${pad(k.getUTCMonth() + 1)}/${pad(k.getUTCDate())}/${k.getUTCFullYear()} ${pad(k.getUTCHours())}:${pad(k.getUTCMinutes())}`;
}

export function adaptRealExport(grid: Pick<Grid, "headers" | "dataRows">): RealExportResult | null {
  const h = grid.headers;
  if (!isRealExport(h)) return null;
  const c = {
    invoice: idx(h, "invoice"), date: idx(h, "date"), phone: idx(h, "phone"), total: idx(h, "total"), os: idx(h, "order status"), ss: idx(h, "shipping status"),
    ops: idx(h, "ops status"), createdBy: idx(h, "created by"), shipDate: idx(h, "shipping date"), products: idx(h, "products"), name: idx(h, "customer"), city: idx(h, "city"), address: idx(h, "address"), payment: idx(h, "payment"), courier: idx(h, "courier"),
  };
  const cell = (r: readonly unknown[], i: number) => (i < 0 ? "" : r[i] === null || r[i] === undefined ? "" : String(r[i]).trim());
  const statusWords: RealExportResult["statusWords"] = {};
  const drafts: DraftSeen[] = [];
  const skipped: RealExportResult["skipped"] = { DRAFT: 0, MERGED: 0, DUPLICATE: 0 };
  const out: unknown[][] = [];
  let shippingDatesUnreadable = 0;
  for (const r of grid.dataRows) {
    if (r.every((v) => v === null || v === undefined || String(v).trim() === "")) { out.push(r as unknown[]); continue; }
    const status = classifyHistoryStatus(cell(r, c.os), cell(r, c.ss), cell(r, c.ops));
    const date = parseHistoryOrderDate(cell(r, c.date));
    if (status.kind === "SKIP") {
      skipped[status.reason]++;
      if (status.reason === "DRAFT" && date.ok) {
        const p = normalizePhone(cell(r, c.phone));
        if (p.status === "VALID") drafts.push({ phoneE164: p.e164, at: date.date });
      }
      continue;
    }
    const composite = `${cell(r, c.os)} | ${cell(r, c.ss)} | ${cell(r, c.ops)}`;
    if (status.kind === "STATE") statusWords[normaliseStatusWord(composite)] = status.state;
    const row: unknown[] = [
      cell(r, c.invoice), date.ok ? templateDate(cell(r, c.date), date.date) : cell(r, c.date), cell(r, c.phone), cell(r, c.total), composite, "etaps export",
      cell(r, c.products), cell(r, c.name), cell(r, c.city), cell(r, c.address), cell(r, c.payment), cell(r, c.courier),
    ];
    if (c.createdBy >= 0) row.push(cell(r, c.createdBy));
    if (c.shipDate >= 0) {
      // a shipping date that cannot be read is left blank (the order is still loaded); it never refuses the whole file
      const raw = cell(r, c.shipDate);
      const shipped = raw === "" ? null : parseHistoryOrderDate(raw);
      if (shipped && !shipped.ok) shippingDatesUnreadable++;
      row.push(shipped && shipped.ok ? templateDate(raw, shipped.date) : "");
    }
    out.push(row);
  }
  const headers: string[] = [...REAL_EXPORT_HEADERS];
  if (c.createdBy >= 0) headers.push("Created By");
  if (c.shipDate >= 0) headers.push("Order Shipped At");
  return { grid: { headers, dataRows: out }, statusWords, drafts, skipped, usesCreatedBy: c.createdBy >= 0, usesShippingDate: c.shipDate >= 0, shippingDatesUnreadable };
}
