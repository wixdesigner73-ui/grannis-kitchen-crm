// The real etaps daily export (orders-YYYY-MM-DD.csv, T-HISTORY / owner message of 12 Nov 2026) is not the template layout:
// it has Order status + Shipping status + Ops status instead of one status, "Phone" instead of "Contact Number", no Created
// By, no Order Source. This turns it, row by row, into the template layout the upload already understands, using the SAME
// status table as the history import (src/lib/history/status.ts), so nothing else in the upload had to be duplicated.
// Pure. What it does with a row:
//   draft / merged / duplicate -> left out (a recent draft is remembered: that customer is paused, src/lib/history/rules.ts)
//   everything else            -> a template row whose "Order Status" is the three words joined ("final | delivered | dispatched");
//                                 the state for each joined text is returned in statusWords for the upload's status map.
// Created By is missing in this layout: website invoices (#...) are website orders; a manual invoice (YYYY/N) is a sale with
// channel UNKNOWN (counts, blocks contact, nobody credited).

import type { Grid } from "@/lib/etaps/read-grid";
import { normaliseStatusWord, type OrderState } from "@/lib/ledger/order-state";
import { normalizePhone } from "@/lib/phone";
import { parseHistoryOrderDate } from "@/lib/history/dates";
import { classifyHistoryStatus, type SkipReason } from "@/lib/history/status";

const norm = (v: unknown) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ").toLowerCase() : "");
const idx = (headers: readonly unknown[], name: string) => headers.findIndex((h) => norm(h) === name);

export const REAL_EXPORT_HEADERS = ["#Invoice", "Date", "Contact Number", "Total amount", "Order Status", "Order Source", "Products", "Customer name", "City", "Shipping Address", "Payment Method", "Courier"];

export type DraftSeen = { phoneE164: string; at: Date };
export type RealExportResult = {
  grid: Pick<Grid, "headers" | "dataRows">;
  statusWords: Record<string, Exclude<OrderState, "UNMAPPED">>;
  drafts: DraftSeen[]; // every draft with a usable phone and date (the caller keeps the recent ones)
  skipped: Record<SkipReason, number>;
};

export function isRealExport(headers: readonly unknown[]): boolean {
  return ["invoice", "date", "phone", "total", "order status", "shipping status"].every((n) => idx(headers, n) >= 0) && idx(headers, "created by") < 0 && idx(headers, "order source") < 0;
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
    ops: idx(h, "ops status"), products: idx(h, "products"), name: idx(h, "customer"), city: idx(h, "city"), address: idx(h, "address"), payment: idx(h, "payment"), courier: idx(h, "courier"),
  };
  const cell = (r: readonly unknown[], i: number) => (i < 0 ? "" : r[i] === null || r[i] === undefined ? "" : String(r[i]).trim());
  const statusWords: RealExportResult["statusWords"] = {};
  const drafts: DraftSeen[] = [];
  const skipped: RealExportResult["skipped"] = { DRAFT: 0, MERGED: 0, DUPLICATE: 0 };
  const out: unknown[][] = [];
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
    out.push([
      cell(r, c.invoice), date.ok ? templateDate(cell(r, c.date), date.date) : cell(r, c.date), cell(r, c.phone), cell(r, c.total), composite, "etaps export",
      cell(r, c.products), cell(r, c.name), cell(r, c.city), cell(r, c.address), cell(r, c.payment), cell(r, c.courier),
    ]);
  }
  return { grid: { headers: [...REAL_EXPORT_HEADERS], dataRows: out }, statusWords, drafts, skipped };
}
