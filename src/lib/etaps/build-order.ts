// From a parsed etaps row to what the CRM does with it (docs/PLAN.md sections 5.5 to 5.8).
// Three outcomes, nothing is written here:
//   ORDER  an order record the upload will create or update;
//   HELD   the row waits for the manager in the held-rows table (invalid phone, or unknown source);
//   TEST   a test order (test phone, or the whole word "test" in the name): no order and no customer are
//          created; it is only counted and logged as resolved.
// Pure: the lookups (status words, usernames, settings, test phones) are passed in.

import { classifyOrder, replacementReason, testReason, type Channel, type ReplacementReason, type TestReason, type UsernameMap } from "@/lib/ledger/classify-order";
import { mapStatusWord, type OrderState } from "@/lib/ledger/order-state";
import { PHONE_ISSUE_LABELS } from "@/lib/phone";
import type { EtapsRow } from "@/lib/etaps/validate-rows";

export type BuildContext = {
  statusMap: Readonly<Record<string, OrderState>>; // OrderStatusMap: lower-case word -> state
  usernames: UsernameMap; // EtapsUser: normalised username -> role (null = not assigned yet)
  websiteInvoicePattern: string; // WEBSITE_INVOICE_PATTERN
  replacementLimit: number; // REPLACEMENT_LIMIT
  testPhones: ReadonlySet<string>; // TestPhone, E.164
  pendingSaleMatch?: (row: EtapsRow) => boolean; // available once pending sales exist (T10)
  // The real etaps export has no Created By column. A manual invoice (not a website one) is then a sale with channel
  // UNKNOWN: it counts, it blocks contact, nobody is credited. (Owner decision, 12 Nov 2026.)
  manualWithoutCreatedByIsUnknown?: boolean;
};

export type OrderRecord = {
  rowNumber: number;
  invoiceNo: string;
  phoneE164: string;
  orderDate: Date;
  total: number;
  channel: Channel;
  createdByUsername: string | null;
  orderSourceRaw: string | null;
  statusRaw: string | null;
  state: OrderState;
  statusUpdatedAt: Date | null;
  shippedAt: Date | null;
  deliveredAt: Date | null;
  cancelReason: string | null;
  deliveryCharges: number | null;
  paymentMethod: string | null;
  courier: string | null;
  productsText: string | null;
  itemsComplete: boolean;
  isReplacement: boolean;
  replacementReason: ReplacementReason | null;
  // customer details, for creating the customer when the phone is new
  customerName: string | null;
  city: string | null;
  address: string | null;
};

export type HeldCode = "INVALID_PHONE" | "UNKNOWN_SOURCE" | "PHONE_CLASH";

export type BuildResult =
  | { kind: "ORDER"; record: OrderRecord; newUsername: string | null; unmappedStatus: string | null }
  | { kind: "HELD"; code: HeldCode; reason: string; row: EtapsRow; newUsername: string | null; unmappedStatus: string | null }
  | { kind: "TEST"; reason: TestReason; rowNumber: number; invoiceNo: string; phoneRaw: string | null };

export function buildOrder(row: EtapsRow, ctx: BuildContext): BuildResult {
  const test = testReason({ phoneE164: row.phoneE164, customerName: row.customerName, testPhones: ctx.testPhones });
  if (test) return { kind: "TEST", reason: test, rowNumber: row.rowNumber, invoiceNo: row.invoiceNo, phoneRaw: row.phoneRaw };

  const status = mapStatusWord(row.statusRaw, ctx.statusMap);
  const unmappedStatus = status.known ? null : status.word || "(empty)";
  const classified = classifyOrder({
    invoiceNo: row.invoiceNo,
    createdBy: row.createdBy,
    usernames: ctx.usernames,
    websiteInvoicePattern: ctx.websiteInvoicePattern,
    pendingSaleMatch: ctx.pendingSaleMatch?.(row) ?? false,
  });

  if (row.phoneE164 === null) {
    const label = row.phoneIssue ? PHONE_ISSUE_LABELS[row.phoneIssue] : "No valid phone number";
    return { kind: "HELD", code: "INVALID_PHONE", reason: `invalid phone: ${label}`, row, newUsername: classified.newUsername, unmappedStatus };
  }
  const unknownIsFine = ctx.manualWithoutCreatedByIsUnknown === true && classified.channel === "UNKNOWN" && classified.heldReason === "no Created By value";
  if (classified.channel === "UNKNOWN" && !unknownIsFine) {
    return { kind: "HELD", code: "UNKNOWN_SOURCE", reason: classified.heldReason ?? "unknown source", row, newUsername: classified.newUsername, unmappedStatus };
  }

  const replacement = replacementReason({ total: row.total, limit: ctx.replacementLimit, orderType: row.orderType, orderSource: row.orderSource });
  const record: OrderRecord = {
    rowNumber: row.rowNumber,
    invoiceNo: row.invoiceNo,
    phoneE164: row.phoneE164,
    orderDate: row.orderDate,
    total: row.total,
    channel: classified.channel,
    createdByUsername: row.createdBy ? row.createdBy.trim().replace(/\s+/g, " ") : null,
    orderSourceRaw: row.orderSource,
    statusRaw: row.statusRaw,
    state: status.state,
    statusUpdatedAt: row.statusAt,
    shippedAt: row.shippedAt,
    deliveredAt: row.deliveredAt,
    cancelReason: row.cancelReason && row.cancelReason !== "-" ? row.cancelReason : null,
    deliveryCharges: row.deliveryCharges,
    paymentMethod: row.paymentMethod,
    courier: row.courier,
    productsText: row.products,
    itemsComplete: row.products !== null && !row.productsTruncated,
    isReplacement: replacement !== null,
    replacementReason: replacement,
    customerName: row.customerName,
    city: row.city,
    address: row.address,
  };
  return { kind: "ORDER", record, newUsername: classified.newUsername, unmappedStatus };
}
