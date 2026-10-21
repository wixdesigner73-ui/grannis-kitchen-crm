// Column mapping for etaps reports (docs/PLAN.md section 5.2). The header names come from the real
// files and CRM_Report_Templates.xlsx. Headers are matched ignoring case, spaces and punctuation, and
// only as a whole name ("Date" never matches "Delivery Date"). Pure: no database.
//
// Tiers follow the template's "Column guide":
//   MUST      "Must have": a file without it is rejected.
//   IMPORTANT "Very important": the file is accepted with a warning that says what will be less accurate.
//   OPTIONAL  everything else.

import { issue, type EtapsIssue } from "@/lib/etaps/issue";

export type ReportKind = "DAILY" | "WEEKLY";

export const FIELD_KEYS = [
  "invoiceNo",
  "orderDate",
  "phone",
  "total",
  "status",
  "orderSource",
  "products",
  "createdBy",
  "orderType",
  "shippedAt",
  "deliveredAt",
  "statusAt",
  "deliveryCharges",
  "paymentMethod",
  "customerName",
  "city",
  "address",
  "cancelReason",
  "courier",
] as const;
export type FieldKey = (typeof FIELD_KEYS)[number];

export type Tier = "MUST" | "IMPORTANT" | "OPTIONAL";

type FieldDef = { aliases: string[]; daily: Tier; weekly: Tier; consequence?: string };

export type ReportMapping = Record<FieldKey, FieldDef>;

export const DEFAULT_MAPPING: ReportMapping = {
  invoiceNo: { aliases: ["#Invoice", "Invoice", "Invoice No"], daily: "MUST", weekly: "MUST" },
  orderDate: { aliases: ["Date", "Created At"], daily: "MUST", weekly: "MUST" },
  phone: { aliases: ["Contact Number", "Contact"], daily: "MUST", weekly: "MUST" },
  total: { aliases: ["Total amount", "Final Total"], daily: "MUST", weekly: "MUST" },
  status: { aliases: ["Order Status", "Status"], daily: "MUST", weekly: "MUST" },
  orderSource: { aliases: ["Order Source"], daily: "MUST", weekly: "MUST" },
  products: { aliases: ["Products", "Product Name"], daily: "MUST", weekly: "MUST" },
  createdBy: {
    aliases: ["Created By"],
    daily: "IMPORTANT",
    weekly: "IMPORTANT",
    consequence: "orders cannot be credited to a call agent, CSR or WhatsApp operator, so they are held as unknown source",
  },
  orderType: {
    aliases: ["Order Type"],
    daily: "IMPORTANT",
    weekly: "IMPORTANT",
    consequence: "replacements are recognised by the total amount only",
  },
  shippedAt: { aliases: ["Order Shipped At"], daily: "IMPORTANT", weekly: "IMPORTANT", consequence: "shipping dates are unknown" },
  deliveredAt: {
    aliases: ["Delivery Date"],
    daily: "OPTIONAL",
    weekly: "IMPORTANT",
    consequence: "the reorder clock cannot start from the real delivery date",
  },
  statusAt: {
    aliases: ["Status Updated At"],
    daily: "OPTIONAL",
    weekly: "IMPORTANT",
    consequence: "an older file cannot be told apart from a newer one when statuses change",
  },
  deliveryCharges: { aliases: ["Delivery Charges"], daily: "OPTIONAL", weekly: "OPTIONAL" },
  paymentMethod: { aliases: ["Payment Method"], daily: "OPTIONAL", weekly: "OPTIONAL" },
  customerName: { aliases: ["Customer name", "Customer Name"], daily: "OPTIONAL", weekly: "OPTIONAL" },
  city: { aliases: ["City"], daily: "OPTIONAL", weekly: "OPTIONAL" },
  address: { aliases: ["Shipping Address"], daily: "OPTIONAL", weekly: "OPTIONAL" },
  cancelReason: { aliases: ["Cancel / Return Reason"], daily: "OPTIONAL", weekly: "OPTIONAL" },
  courier: { aliases: ["Courier"], daily: "OPTIONAL", weekly: "OPTIONAL" },
};

export function normaliseHeader(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
}

export const FIELD_LABELS: Record<FieldKey, string> = {
  invoiceNo: "#Invoice",
  orderDate: "Date",
  phone: "Contact Number",
  total: "Total amount",
  status: "Order Status",
  orderSource: "Order Source",
  products: "Products",
  createdBy: "Created By",
  orderType: "Order Type",
  shippedAt: "Order Shipped At",
  deliveredAt: "Delivery Date",
  statusAt: "Status Updated At",
  deliveryCharges: "Delivery Charges",
  paymentMethod: "Payment Method",
  customerName: "Customer name",
  city: "City",
  address: "Shipping Address",
  cancelReason: "Cancel / Return Reason",
  courier: "Courier",
};

export type ResolvedHeaders =
  | {
      ok: true;
      columns: Partial<Record<FieldKey, number>>; // field -> zero-based column index
      extraHeaders: string[]; // columns the CRM ignores
      warnings: EtapsIssue[];
    }
  | { ok: false; errors: EtapsIssue[]; warnings: EtapsIssue[] };

export function resolveHeaders(headers: readonly unknown[], kind: ReportKind, mapping: ReportMapping = DEFAULT_MAPPING): ResolvedHeaders {
  const errors: EtapsIssue[] = [];
  const warnings: EtapsIssue[] = [];
  const columns: Partial<Record<FieldKey, number>> = {};
  const used = new Set<number>();

  const normalised = headers.map(normaliseHeader);

  for (const key of FIELD_KEYS) {
    const def = mapping[key];
    const wanted = new Set(def.aliases.map(normaliseHeader));
    const hits = normalised.map((h, i) => (h !== "" && wanted.has(h) ? i : -1)).filter((i) => i >= 0);
    const tier = kind === "DAILY" ? def.daily : def.weekly;

    if (hits.length > 1) {
      errors.push(issue("ERROR", "DUPLICATE_COLUMN", `Two columns match "${FIELD_LABELS[key]}" (${hits.map((i) => `"${String(headers[i]).trim()}"`).join(" and ")}). Keep only one.`, { field: key }));
      continue;
    }
    if (hits.length === 0) {
      if (tier === "MUST") {
        errors.push(issue("ERROR", "MISSING_COLUMN", `The file has no "${FIELD_LABELS[key]}" column, which the CRM cannot work without.`, { field: key }));
      } else if (tier === "IMPORTANT") {
        warnings.push(issue("WARNING", "MISSING_IMPORTANT_COLUMN", `The file has no "${FIELD_LABELS[key]}" column: ${def.consequence ?? "the CRM will be less accurate"}.`, { field: key }));
      }
      continue;
    }
    columns[key] = hits[0];
    used.add(hits[0]);
  }

  if (errors.length > 0) return { ok: false, errors, warnings };

  const extraHeaders = headers
    .map((h, i) => ({ h, i }))
    .filter(({ h, i }) => !used.has(i) && typeof h === "string" && h.trim() !== "")
    .map(({ h }) => String(h).trim());
  if (extraHeaders.length > 0) {
    warnings.push(issue("WARNING", "EXTRA_COLUMNS", `Columns the CRM ignores: ${extraHeaders.join(", ")}.`));
  }
  return { ok: true, columns, extraHeaders, warnings };
}
