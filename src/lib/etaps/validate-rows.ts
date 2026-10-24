// Row checks for an etaps report that already has its headers resolved (docs/PLAN.md sections 5.3, 5.5).
// Turns grid rows into plain records and lists every problem. Nothing is written anywhere. Pure.
//
// Two kinds of problem:
//   - a date that cannot be read in MM/DD/YYYY HH:mm  -> the whole FILE is refused (`fileRejected`),
//     because a wrong date format would silently move orders to the wrong days;
//   - a bad row (no invoice number, unreadable total)  -> only that ROW is rejected.
// A bad or missing phone does not reject the row: the record is kept with `phoneE164 = null` and the
// reason, so the order can be held for the manager instead of being lost.

import { BAD_DATE_MESSAGES, isEmptyCell, parseEtapsDate, type ParsedDate } from "@/lib/etaps/dates";
import { issue, type EtapsIssue } from "@/lib/etaps/issue";
import { FIELD_LABELS, type FieldKey } from "@/lib/etaps/mapping";
import { PHONE_ISSUE_LABELS, normalizePhone, type PhoneIssue } from "@/lib/phone";

export type EtapsRow = {
  rowNumber: number;
  invoiceNo: string;
  orderDate: Date;
  phoneRaw: string | null;
  phoneE164: string | null;
  phoneIssue: PhoneIssue | null;
  total: number;
  statusRaw: string | null;
  orderSource: string | null;
  products: string | null;
  productsTruncated: boolean;
  createdBy: string | null;
  orderType: string | null;
  shippedAt: Date | null;
  deliveredAt: Date | null;
  statusAt: Date | null;
  deliveryCharges: number | null;
  paymentMethod: string | null;
  customerName: string | null;
  city: string | null;
  address: string | null;
  cancelReason: string | null;
  courier: string | null;
};

export type ValidationResult = {
  rows: EtapsRow[];
  issues: EtapsIssue[];
  fileRejected: boolean; // a date could not be read, or the file is too big
  rowsRead: number; // non-blank data rows
  rowsRejected: number;
  blankRowsSkipped: number;
  duplicatesIdentical: number; // same invoice twice with identical content: counted once
  duplicatesDifferent: number; // same invoice twice with different content: the newer one is kept
};

export type ValidateOptions = { maxRows?: number };

const TRUNCATED = /see more products/i;

function text(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return null;
  const t = String(value).trim();
  return t === "" ? null : t;
}

// Plain numbers, or text such as "₨ 2,750.00" / "Rs. 2750".
export function parseAmount(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) && value >= 0 ? value : null;
  if (typeof value !== "string") return null;
  const cleaned = value.normalize("NFKC").replace(/[₨\s,]/g, "").replace(/^rs\.?/i, "");
  if (!/^\d+(\.\d+)?$/.test(cleaned)) return null;
  return Number(cleaned);
}

function sameRow(a: EtapsRow, b: EtapsRow): boolean {
  const { rowNumber: _ra, ...ra } = a;
  const { rowNumber: _rb, ...rb } = b;
  void _ra;
  void _rb;
  return JSON.stringify(ra) === JSON.stringify(rb);
}

const YIELD_EVERY = 1000;

// The checks are one generator that pauses every 1,000 rows. validateRows runs it straight through
// (tests, small files); validateRowsAsync hands control back to the server between slices, so a big
// upload does not freeze the live agent's requests for seconds (measured in T8a-2).
export function validateRows(
  dataRows: readonly (readonly unknown[])[],
  columns: Partial<Record<FieldKey, number>>,
  options: ValidateOptions = {}
): ValidationResult {
  const run = validateGen(dataRows, columns, options);
  for (;;) {
    const step = run.next();
    if (step.done) return step.value;
  }
}

export async function validateRowsAsync(
  dataRows: readonly (readonly unknown[])[],
  columns: Partial<Record<FieldKey, number>>,
  options: ValidateOptions = {}
): Promise<ValidationResult> {
  const run = validateGen(dataRows, columns, options);
  for (;;) {
    const step = run.next();
    if (step.done) return step.value;
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
}

function* validateGen(
  dataRows: readonly (readonly unknown[])[],
  columns: Partial<Record<FieldKey, number>>,
  options: ValidateOptions
): Generator<void, ValidationResult, void> {
  const maxRows = options.maxRows ?? 20_000;
  const issues: EtapsIssue[] = [];
  const empty: ValidationResult = { rows: [], issues, fileRejected: false, rowsRead: 0, rowsRejected: 0, blankRowsSkipped: 0, duplicatesIdentical: 0, duplicatesDifferent: 0 };

  if (dataRows.length > maxRows) {
    issues.push(issue("ERROR", "TOO_MANY_ROWS", `The file has ${dataRows.length} rows; the limit is ${maxRows}.`));
    return { ...empty, fileRejected: true };
  }

  const cell = (row: readonly unknown[], key: FieldKey): unknown => (columns[key] === undefined ? undefined : row[columns[key]!]);

  const parsed: EtapsRow[] = [];
  let rowsRead = 0;
  let rowsRejected = 0;
  let blank = 0;
  let fileRejected = false;

  for (let index = 0; index < dataRows.length; index++) {
    if (index > 0 && index % YIELD_EVERY === 0) yield;
    const row = dataRows[index];
    const rowNumber = index + 2; // header is row 1
    if (row.every(isEmptyCell)) {
      blank++;
      continue;
    }
    rowsRead++;

    // ---- dates: any unreadable date refuses the file
    const readDate = (key: FieldKey, required: boolean): Date | null => {
      const result: ParsedDate = parseEtapsDate(cell(row, key));
      if (result.kind === "ok") return result.date;
      if (result.kind === "empty") {
        if (required) {
          fileRejected = true;
          issues.push(issue("ERROR", "DATE_MISSING", `"${FIELD_LABELS[key]}" is empty.`, { rowNumber, field: key }));
        }
        return null;
      }
      fileRejected = true;
      issues.push(issue("ERROR", `DATE_${result.reason}`, `"${FIELD_LABELS[key]}" value "${result.text}" ${BAD_DATE_MESSAGES[result.reason]}.`, { rowNumber, field: key }));
      return null;
    };
    const orderDate = readDate("orderDate", true);
    const shippedAt = readDate("shippedAt", false);
    const deliveredAt = readDate("deliveredAt", false);
    const statusAt = readDate("statusAt", false);

    // ---- row-level checks
    const invoiceNo = text(cell(row, "invoiceNo"));
    if (!invoiceNo) {
      rowsRejected++;
      issues.push(issue("ERROR", "MISSING_INVOICE", "No invoice number, so the order cannot be matched.", { rowNumber, field: "invoiceNo" }));
      continue;
    }
    const total = parseAmount(cell(row, "total"));
    if (total === null) {
      rowsRejected++;
      issues.push(issue("ERROR", "INVALID_TOTAL", `"Total amount" value "${text(cell(row, "total")) ?? ""}" is not a valid amount.`, { rowNumber, field: "total" }));
      continue;
    }
    if (orderDate === null) {
      rowsRejected++;
      continue; // the date error is already recorded and the file is refused
    }

    let deliveryCharges: number | null = null;
    const chargesRaw = cell(row, "deliveryCharges");
    if (!isEmptyCell(chargesRaw)) {
      deliveryCharges = parseAmount(chargesRaw);
      if (deliveryCharges === null) issues.push(issue("WARNING", "INVALID_DELIVERY_CHARGES", `"Delivery Charges" value "${text(chargesRaw) ?? ""}" is not a valid amount and is ignored.`, { rowNumber, field: "deliveryCharges" }));
    }

    const phoneCell = cell(row, "phone");
    const phone = normalizePhone(phoneCell);
    if (phone.status === "INVALID") {
      issues.push(issue("WARNING", "INVALID_PHONE", `Phone number: ${PHONE_ISSUE_LABELS[phone.issue]}. The order is kept and held for the manager.`, { rowNumber, field: "phone" }));
    } else if (phone.repaired) {
      issues.push(issue("WARNING", "PHONE_REPAIRED", "Phone number had its leading zero restored (the spreadsheet had dropped it).", { rowNumber, field: "phone" }));
    }

    const products = text(cell(row, "products"));
    const productsTruncated = products !== null && TRUNCATED.test(products);
    if (productsTruncated) {
      issues.push(issue("WARNING", "ITEMS_TRUNCATED", 'etaps cut the product list short ("See more Products.."). The order total is still used.', { rowNumber, field: "products" }));
    }

    parsed.push({
      rowNumber,
      invoiceNo,
      orderDate,
      phoneRaw: text(phoneCell),
      phoneE164: phone.status === "VALID" ? phone.e164 : null,
      phoneIssue: phone.status === "INVALID" ? phone.issue : null,
      total,
      statusRaw: text(cell(row, "status")),
      orderSource: text(cell(row, "orderSource")),
      products,
      productsTruncated,
      createdBy: text(cell(row, "createdBy")),
      orderType: text(cell(row, "orderType")),
      shippedAt,
      deliveredAt,
      statusAt,
      deliveryCharges,
      paymentMethod: text(cell(row, "paymentMethod")),
      customerName: text(cell(row, "customerName")),
      city: text(cell(row, "city")),
      address: text(cell(row, "address")),
      cancelReason: text(cell(row, "cancelReason")),
      courier: text(cell(row, "courier")),
    });
  }

  // ---- duplicate invoices inside the file
  const byInvoice = new Map<string, EtapsRow>();
  let identical = 0;
  let different = 0;
  for (const row of parsed) {
    const earlier = byInvoice.get(row.invoiceNo);
    if (!earlier) {
      byInvoice.set(row.invoiceNo, row);
      continue;
    }
    if (sameRow(earlier, row)) {
      identical++;
      continue;
    }
    different++;
    const rowTime = row.statusAt?.getTime() ?? Number.NEGATIVE_INFINITY;
    const earlierTime = earlier.statusAt?.getTime() ?? Number.NEGATIVE_INFINITY;
    const winner = rowTime >= earlierTime ? row : earlier; // equal: the later row in the file wins
    byInvoice.set(row.invoiceNo, winner);
    for (const r of [earlier, row]) {
      issues.push(issue("WARNING", "DUPLICATE_INVOICE_DIFFERENT", `Invoice ${row.invoiceNo} appears on rows ${earlier.rowNumber} and ${row.rowNumber} with different details; row ${winner.rowNumber} was kept.`, { rowNumber: r.rowNumber, field: "invoiceNo" }));
    }
  }

  return {
    rows: [...byInvoice.values()].sort((a, b) => a.rowNumber - b.rowNumber),
    issues,
    fileRejected,
    rowsRead,
    rowsRejected,
    blankRowsSkipped: blank,
    duplicatesIdentical: identical,
    duplicatesDifferent: different,
  };
}
