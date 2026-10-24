import { describe, expect, it } from "vitest";
import { formatKarachi } from "@/lib/time";
import { resolveHeaders } from "@/lib/etaps/mapping";
import { parseAmount, validateRows, validateRowsAsync } from "@/lib/etaps/validate-rows";

// Columns in the order of the real weekly file.
const HEADERS = ["#Invoice", "Date", "Contact Number", "Customer name", "Total amount", "Order Source", "Created By", "Order Type", "Order Status", "Payment Method", "Products", "Order Shipped At", "Delivery Date", "Status Updated At", "Cancel / Return Reason", "Courier"];
const resolved = resolveHeaders(HEADERS, "WEEKLY");
if (!resolved.ok) throw new Error("fixture headers must resolve");
const columns = resolved.columns;

type Over = Partial<Record<(typeof HEADERS)[number], unknown>>;
const row = (over: Over = {}): unknown[] => {
  const base: Record<string, unknown> = {
    "#Invoice": "#124500",
    Date: "10/16/2026 14:35",
    "Contact Number": "+923001234567",
    "Customer name": "Ayesha Test-Fixture",
    "Total amount": 2750,
    "Order Source": "Shopify",
    "Created By": "Shopify",
    "Order Type": "Normal",
    "Order Status": "Delivered",
    "Payment Method": "COD",
    Products: "1 x Oats With Nuts Breakfast Essential-500g-1353-1",
    "Order Shipped At": "10/16/2026 17:30",
    "Delivery Date": "10/22/2026 12:10",
    "Status Updated At": "10/22/2026 12:10",
    "Cancel / Return Reason": "-",
    Courier: "TCS",
    ...over,
  };
  return HEADERS.map((h) => base[h]);
};

describe("parseAmount", () => {
  it.each([
    [2750, 2750],
    ["2750", 2750],
    ["2,750.00", 2750],
    ["₨ 2,750.00", 2750],
    ["Rs. 2750", 2750],
    [0, 0],
    ["0", 0],
  ])("%j -> %j", (input, expected) => expect(parseAmount(input)).toBe(expected));
  it.each([[-5], ["abc"], [""], [null], [Number.NaN], ["12.5.1"], ["1e5"]])("%j is not an amount", (input) => expect(parseAmount(input)).toBeNull());
});

describe("validateRows: a good row", () => {
  const result = validateRows([row()], columns);
  it("is read into a record", () => {
    expect(result.fileRejected).toBe(false);
    expect(result.rows).toHaveLength(1);
    const r = result.rows[0];
    expect(r.rowNumber).toBe(2);
    expect(r.invoiceNo).toBe("#124500");
    expect(r.phoneE164).toBe("+923001234567");
    expect(r.total).toBe(2750);
    expect(r.statusRaw).toBe("Delivered");
    expect(r.createdBy).toBe("Shopify");
    expect(formatKarachi(r.orderDate)).toBe("2026-10-16 14:35");
    expect(r.deliveredAt && formatKarachi(r.deliveredAt)).toBe("2026-10-22 12:10");
    expect(r.cancelReason).toBe("-");
  });
  it("has no issues", () => expect(result.issues).toEqual([]));
});

describe("validateRows: dates refuse the whole file", () => {
  it("one unreadable date refuses the file and names the row", () => {
    const r = validateRows([row(), row({ "#Invoice": "#124501", Date: "16/10/2026 09:00" })], columns);
    expect(r.fileRejected).toBe(true);
    expect(r.issues[0]).toMatchObject({ code: "DATE_DD_MM", rowNumber: 3, field: "orderDate" });
  });
  it("a bad shipped date also refuses the file", () => {
    const r = validateRows([row({ "Order Shipped At": "yesterday" })], columns);
    expect(r.fileRejected).toBe(true);
    expect(r.issues[0]).toMatchObject({ code: "DATE_FORMAT", field: "shippedAt" });
  });
  it("an empty order date refuses the file", () => {
    const r = validateRows([row({ Date: "" })], columns);
    expect(r.fileRejected).toBe(true);
    expect(r.issues[0].code).toBe("DATE_MISSING");
  });
  it('"-" in the optional date columns is fine', () => {
    const r = validateRows([row({ "Order Shipped At": "-", "Delivery Date": "-", "Status Updated At": "-" })], columns);
    expect(r.fileRejected).toBe(false);
    expect(r.rows[0].shippedAt).toBeNull();
    expect(r.rows[0].deliveredAt).toBeNull();
  });
  it("reports every bad date, not only the first", () => {
    const r = validateRows([row({ Date: "bad" }), row({ "#Invoice": "#2", Date: "worse" })], columns);
    expect(r.issues.filter((i) => i.code === "DATE_FORMAT")).toHaveLength(2);
  });
});

describe("validateRows: bad rows are rejected one by one", () => {
  it("a row without an invoice number", () => {
    const r = validateRows([row({ "#Invoice": " " }), row({ "#Invoice": "#2" })], columns);
    expect(r.fileRejected).toBe(false);
    expect(r.rowsRejected).toBe(1);
    expect(r.rows.map((x) => x.invoiceNo)).toEqual(["#2"]);
    expect(r.issues[0]).toMatchObject({ code: "MISSING_INVOICE", rowNumber: 2 });
  });
  it("a row with an unreadable total", () => {
    const r = validateRows([row({ "Total amount": "free" })], columns);
    expect(r.rowsRejected).toBe(1);
    expect(r.issues[0].code).toBe("INVALID_TOTAL");
  });
  it("a zero total is kept (replacements are decided later)", () => {
    expect(validateRows([row({ "Total amount": 0 })], columns).rows[0].total).toBe(0);
  });
  it("blank rows are skipped, not counted as rejected", () => {
    const r = validateRows([row(), HEADERS.map(() => null), HEADERS.map(() => "")], columns);
    expect(r.blankRowsSkipped).toBe(2);
    expect(r.rowsRead).toBe(1);
    expect(r.rowsRejected).toBe(0);
  });
  it("row numbers match Excel (header is row 1)", () => {
    const r = validateRows([row(), row({ "#Invoice": "#2", "Total amount": "x" })], columns);
    expect(r.issues[0].rowNumber).toBe(3);
  });
});

describe("validateRows: phone numbers", () => {
  it("an invalid phone keeps the row, with the reason", () => {
    const r = validateRows([row({ "Contact Number": "042-35761234" })], columns);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0].phoneE164).toBeNull();
    expect(r.rows[0].phoneIssue).toBe("NOT_MOBILE");
    expect(r.rows[0].phoneRaw).toBe("042-35761234");
    expect(r.issues[0]).toMatchObject({ code: "INVALID_PHONE", severity: "WARNING" });
  });
  it("a missing phone keeps the row", () => {
    const r = validateRows([row({ "Contact Number": null })], columns);
    expect(r.rows[0].phoneIssue).toBe("EMPTY");
  });
  it("a number from Excel without its leading zero is repaired and flagged", () => {
    const r = validateRows([row({ "Contact Number": 3001234567 })], columns);
    expect(r.rows[0].phoneE164).toBe("+923001234567");
    expect(r.issues.map((i) => i.code)).toContain("PHONE_REPAIRED");
  });
  it("local and international spellings give the same identity", () => {
    const a = validateRows([row({ "Contact Number": "0300-1234567" })], columns).rows[0].phoneE164;
    const b = validateRows([row({ "Contact Number": "+92 300 1234567" })], columns).rows[0].phoneE164;
    expect(a).toBe(b);
  });
});

describe("validateRows: products and amounts", () => {
  it('flags the "See more Products.." cut-off', () => {
    const r = validateRows([row({ Products: "1 x Oats-500g-1353-1 See more Products.." })], columns);
    expect(r.rows[0].productsTruncated).toBe(true);
    expect(r.issues[0].code).toBe("ITEMS_TRUNCATED");
  });
  it("a full product list is not flagged", () => {
    expect(validateRows([row()], columns).rows[0].productsTruncated).toBe(false);
  });
  it("an unreadable delivery charge is ignored with a warning", () => {
    const withCharges = resolveHeaders([...HEADERS, "Delivery Charges"], "WEEKLY");
    if (!withCharges.ok) throw new Error("x");
    const r = validateRows([[...row(), "n/a"]], withCharges.columns);
    expect(r.rows[0].deliveryCharges).toBeNull();
    expect(r.issues[0].code).toBe("INVALID_DELIVERY_CHARGES");
  });
});

describe("validateRows: duplicate invoices", () => {
  it("an identical repeat is counted once", () => {
    const r = validateRows([row(), row()], columns);
    expect(r.rows).toHaveLength(1);
    expect(r.duplicatesIdentical).toBe(1);
    expect(r.issues).toEqual([]);
  });
  it("different details: the later status update wins and both rows are flagged", () => {
    const r = validateRows(
      [row({ "Order Status": "Shipped", "Status Updated At": "10/18/2026 10:00" }), row({ "Order Status": "Delivered", "Status Updated At": "10/22/2026 12:10" })],
      columns
    );
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0].statusRaw).toBe("Delivered");
    expect(r.duplicatesDifferent).toBe(1);
    const flagged = r.issues.filter((i) => i.code === "DUPLICATE_INVOICE_DIFFERENT").map((i) => i.rowNumber);
    expect(flagged).toEqual([2, 3]);
  });
  it("the earlier row wins when it has the later status update", () => {
    const r = validateRows(
      [row({ "Order Status": "Delivered", "Status Updated At": "10/22/2026 12:10" }), row({ "Order Status": "Shipped", "Status Updated At": "10/18/2026 10:00" })],
      columns
    );
    expect(r.rows[0].statusRaw).toBe("Delivered");
  });
  it("with no status times the later row in the file wins", () => {
    const r = validateRows([row({ "Order Status": "Shipped", "Status Updated At": "-" }), row({ "Order Status": "Delivered", "Status Updated At": "-" })], columns);
    expect(r.rows[0].statusRaw).toBe("Delivered");
  });
  it("different invoice numbers stay separate orders", () => {
    const r = validateRows([row({ "#Invoice": "2026/11444" }), row({ "#Invoice": "2026/11445" })], columns);
    expect(r.rows).toHaveLength(2);
  });
});

describe("validateRowsAsync", () => {
  it("gives exactly the same result as validateRows, and hands control back while it works", async () => {
    const many = Array.from({ length: 2600 }, (_, i) => row({ "#Invoice": `2026/${30000 + i}`, ...(i % 700 === 0 ? { "Total amount": "free" } : {}) }));
    let ticks = 0;
    const interval = setInterval(() => ticks++, 0);
    const asyncResult = await validateRowsAsync(many, columns);
    clearInterval(interval);
    const syncResult = validateRows(many, columns);
    expect(asyncResult.rows).toEqual(syncResult.rows);
    expect(asyncResult.issues).toEqual(syncResult.issues);
    expect(asyncResult.rowsRejected).toBe(syncResult.rowsRejected);
    expect(ticks).toBeGreaterThan(0); // other work (timers) ran in between the 1,000-row slices
  });
});

describe("validateRows: size", () => {
  it("refuses more rows than the limit", () => {
    const r = validateRows([row(), row({ "#Invoice": "#2" }), row({ "#Invoice": "#3" })], columns, { maxRows: 2 });
    expect(r.fileRejected).toBe(true);
    expect(r.issues[0].code).toBe("TOO_MANY_ROWS");
    expect(r.rows).toEqual([]);
  });
  it("handles 5,000 rows quickly", () => {
    const many = Array.from({ length: 5000 }, (_, i) => row({ "#Invoice": `2026/${10000 + i}` }));
    const start = Date.now();
    const r = validateRows(many, columns);
    expect(r.rows).toHaveLength(5000);
    expect(Date.now() - start).toBeLessThan(5000);
  });
});
