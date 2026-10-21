import { describe, expect, it } from "vitest";
import { normaliseHeader, resolveHeaders } from "@/lib/etaps/mapping";

// The header rows of the real files (names only, no data).
const DAILY = ["#Invoice", "Date", "Contact Number", "Customer name", "Total amount", "Delivery Charges", "Order Source", "Created By", "Order Status", "Payment Method", "Products", "City", "Shipping Address", "Order Shipped At"];
const WEEKLY = ["#Invoice", "Date", "Contact Number", "Customer name", "Total amount", "Order Source", "Created By", "Order Type", "Order Status", "Payment Method", "Products", "Order Shipped At", "Delivery Date", "Status Updated At", "Cancel / Return Reason", "Courier"];
const YESTERDAY = ["Date", "Delivery Date", "Order Shipped At", "Total amount", "Customer name", "Shipping Address", "Contact Number", "Order Source", "Products", "#Invoice"];

describe("normaliseHeader", () => {
  it("ignores case, spaces and punctuation", () => {
    expect(normaliseHeader("  #Invoice ")).toBe("invoice");
    expect(normaliseHeader("Cancel / Return Reason")).toBe("cancelreturnreason");
    expect(normaliseHeader("TOTAL   AMOUNT")).toBe("totalamount");
  });
  it("is empty for non-text", () => {
    expect(normaliseHeader(null)).toBe("");
    expect(normaliseHeader(5)).toBe("");
  });
});

describe("resolveHeaders with the real daily header", () => {
  const result = resolveHeaders(DAILY, "DAILY");
  it("is accepted and maps every column", () => {
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.columns.invoiceNo).toBe(0);
    expect(result.columns.orderDate).toBe(1);
    expect(result.columns.phone).toBe(2);
    expect(result.columns.total).toBe(4);
    expect(result.columns.createdBy).toBe(7);
    expect(result.columns.status).toBe(8);
    expect(result.columns.shippedAt).toBe(13);
    expect(result.extraHeaders).toEqual([]);
  });
  it('"Date" is not confused with "Delivery Date"', () => {
    const r = resolveHeaders(WEEKLY, "WEEKLY");
    expect(r.ok && r.columns.orderDate).toBe(1);
    expect(r.ok && r.columns.deliveredAt).toBe(12);
  });
  it("warns that Order Type is missing (the real daily file has none)", () => {
    expect(result.warnings.map((w) => w.field)).toContain("orderType");
    expect(result.warnings.every((w) => w.severity === "WARNING")).toBe(true);
  });
  it("does not warn about the weekly-only columns on a daily file", () => {
    expect(result.warnings.map((w) => w.field)).not.toContain("deliveredAt");
    expect(result.warnings.map((w) => w.field)).not.toContain("statusAt");
  });
});

describe("resolveHeaders with the real weekly header", () => {
  it("is accepted without warnings about missing columns", () => {
    const r = resolveHeaders(WEEKLY, "WEEKLY");
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.warnings).toEqual([]);
    if (r.ok) expect(r.columns.cancelReason).toBe(14);
  });
  it("warns when the weekly delivery columns are missing", () => {
    const headers = WEEKLY.filter((h) => h !== "Delivery Date" && h !== "Status Updated At");
    const r = resolveHeaders(headers, "WEEKLY");
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.warnings.map((w) => w.field).sort()).toEqual(["deliveredAt", "statusAt"]);
  });
});

describe("resolveHeaders with the real 'Yesterday' file", () => {
  it("is refused: it has no Order Status column", () => {
    const r = resolveHeaders(YESTERDAY, "DAILY");
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors.map((e) => e.field)).toEqual(["status"]);
      expect(r.errors[0].code).toBe("MISSING_COLUMN");
    }
  });
  it("also lacks Created By, which only warns", () => {
    const r = resolveHeaders(YESTERDAY, "DAILY");
    expect(r.warnings.map((w) => w.field)).toContain("createdBy");
  });
});

describe("resolveHeaders rules", () => {
  it("accepts aliases, any case and spacing", () => {
    const headers = ["invoice no", "CREATED AT", "contact", "final total", "status", "order source", "product name"];
    const r = resolveHeaders(headers, "DAILY");
    expect(r.ok).toBe(true);
    if (r.ok) expect(Object.keys(r.columns)).toHaveLength(7);
  });
  it("refuses two columns for the same field", () => {
    const r = resolveHeaders([...DAILY, "Invoice"], "DAILY");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors[0].code).toBe("DUPLICATE_COLUMN");
  });
  it("lists every missing must-have column", () => {
    const r = resolveHeaders(["Date", "Products"], "DAILY");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.map((e) => e.field).sort()).toEqual(["invoiceNo", "orderSource", "phone", "status", "total"]);
  });
  it("lists the extra columns it ignores", () => {
    const r = resolveHeaders([...DAILY, "Rider Name"], "DAILY");
    expect(r.ok && r.extraHeaders).toEqual(["Rider Name"]);
    expect(r.warnings.some((w) => w.code === "EXTRA_COLUMNS")).toBe(true);
  });
  it("blank header cells are not extra columns", () => {
    const r = resolveHeaders([...DAILY, null, ""], "DAILY");
    expect(r.ok && r.extraHeaders).toEqual([]);
  });
});
