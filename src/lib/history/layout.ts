// T-HISTORY: which file layout we are looking at. Pure: works on plain cell arrays (index 0 = column A).
//   orders: header in row 1 (the 99,935-row xlsx and the daily orders-YYYY-MM-DD.csv share these names);
//   big call file: header in row 1, snake_case names (id, start_date, call_dispistion ...);
//   newest call report: a title row, the header in row 2, and the data one column to the LEFT of its header from
//   "Cell Number" to "Hangup By" (the Customer Name column is missing from the data). Order ID and Calling No keep
//   their place. A file that has been re-saved in Excel may be aligned instead; both are accepted, anything else is refused.

import { mapCall } from "@/lib/history/calls";

const norm = (v: unknown) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ").toLowerCase() : "");
const indexOfName = (headers: readonly unknown[], name: string) => headers.findIndex((h) => norm(h) === name.toLowerCase());

export type OrderColumns = Record<"invoice" | "date" | "phone" | "total" | "orderStatus" | "shippingStatus", number> &
  Partial<Record<"customer" | "city" | "address" | "opsStatus" | "products" | "storeOrderId" | "courier" | "payment" | "createdBy" | "orderSource" | "deliveryDate", number>>;

export type OrderLayoutResult = { ok: true; cols: OrderColumns } | { ok: false; missing: string[] };

export function detectOrderLayout(headers: readonly unknown[]): OrderLayoutResult {
  const required: [keyof OrderColumns, string][] = [
    ["invoice", "invoice"], ["date", "date"], ["phone", "phone"], ["total", "total"], ["orderStatus", "order status"], ["shippingStatus", "shipping status"],
  ];
  const missing = required.filter(([, n]) => indexOfName(headers, n) < 0).map(([, n]) => n);
  if (missing.length) return { ok: false, missing };
  const cols: Record<string, number> = {};
  for (const [k, n] of required) cols[k] = indexOfName(headers, n);
  const optional: [string, string][] = [
    ["customer", "customer"], ["city", "city"], ["address", "address"], ["opsStatus", "ops status"], ["products", "products"], ["storeOrderId", "store order id"],
    ["courier", "courier"], ["payment", "payment"], ["createdBy", "created by"], ["orderSource", "order source"], ["deliveryDate", "delivery date"],
  ];
  for (const [k, n] of optional) { const i = indexOfName(headers, n); if (i >= 0) cols[k] = i; }
  return { ok: true, cols: cols as OrderColumns };
}

export type CallColumns = {
  file: "BIG" | "SMALL";
  start: number; phone: number; type: number; disp: number; agent: number;
  durationSecs: number | null; answeredSecs: number | null; externalId: number | null; orderId: number | null;
  firstDataRow: number; // 0-based index of the first data row
  layout?: "SHIFTED" | "ALIGNED";
};
export type CallLayoutResult = { ok: true; cols: CallColumns } | { ok: false; error: string };

export function detectBigCallLayout(headers: readonly unknown[]): CallLayoutResult {
  const names = { id: "id", start: "start_date", type: "call_type", phone: "cell_number", disp: "call_dispistion", agent: "agent_name" };
  const missing = Object.values(names).filter((n) => indexOfName(headers, n) < 0);
  if (missing.length) return { ok: false, error: `The call file is missing the column(s): ${missing.join(", ")}.` };
  const at = (n: string) => indexOfName(headers, n);
  const order = at("order_id");
  return {
    ok: true,
    cols: {
      file: "BIG", start: at(names.start), phone: at(names.phone), type: at(names.type), disp: at(names.disp), agent: at(names.agent),
      durationSecs: at("call_duration") >= 0 ? at("call_duration") : null, answeredSecs: at("answered_secs") >= 0 ? at("answered_secs") : null,
      externalId: at(names.id), orderId: order >= 0 ? order : null, firstDataRow: 1,
    },
  };
}

const looksLikePhone = (v: unknown) => typeof v === "string" && /^\+?\d{9,15}$/.test(v.trim());

// rows: the first rows of the sheet (title row, header row, then data), each an array indexed by column (A = 0).
export function detectSmallCallLayout(rows: readonly (readonly unknown[])[]): CallLayoutResult {
  if (rows.length < 3) return { ok: false, error: "The call report has no data rows." };
  const title = rows[0].filter((v) => v !== null && v !== undefined && String(v).trim() !== "");
  const headers = rows[1];
  if (title.length !== 1) return { ok: false, error: "The call report should start with one title row and the header in row 2." };
  const hi = (n: string) => indexOfName(headers, n);
  const need = ["call type", "start date", "cell number", "call disposition", "agent name"];
  const missing = need.filter((n) => hi(n) < 0);
  if (missing.length) return { ok: false, error: `The call report is missing the header(s): ${missing.join(", ")}.` };

  const data = rows.slice(2).filter((r) => r.some((v) => v !== null && v !== undefined && String(v).trim() !== "")).slice(0, 300);
  for (const shift of [1, 0]) {
    const col = (name: string) => hi(name) - shift;
    const cols: CallColumns = {
      file: "SMALL", start: hi("start date"), type: hi("call type"), phone: col("cell number"), disp: col("call disposition"), agent: col("agent name"),
      durationSecs: hi("total duration") >= 0 ? hi("total duration") : null, answeredSecs: hi("call duration") >= 0 ? hi("call duration") : null,
      externalId: null, orderId: hi("order id") >= 0 ? hi("order id") : null, firstDataRow: 2, layout: shift === 1 ? "SHIFTED" : "ALIGNED",
    };
    const known = data.filter((r) => { const m = mapCall(r[cols.type], r[cols.disp]); return m.keep || m.reason !== "UNKNOWN"; }).length;
    const phones = data.filter((r) => looksLikePhone(r[cols.phone])).length;
    if (data.length > 0 && known / data.length >= 0.97 && phones / data.length >= 0.9) return { ok: true, cols };
  }
  return { ok: false, error: "The call report columns do not line up with either known layout (shifted by one column, or aligned). Re-save it from etaps or tell me." };
}

// "1:05", "01:05:09" or plain seconds -> seconds; anything else -> null.
export function parseDurationSecs(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v) && v >= 0) return Math.round(v);
  if (typeof v !== "string") return null;
  const m = /^(?:(\d+):)?(\d{1,2}):(\d{2})$/.exec(v.trim());
  if (m) return Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  return /^\d+$/.test(v.trim()) ? Number(v.trim()) : null;
}
