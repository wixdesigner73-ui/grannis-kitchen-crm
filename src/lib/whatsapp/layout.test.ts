import { describe, expect, it } from "vitest";
import { DEFAULT_LAYOUT, firstNameOf, renderRow, validateLayout, valueFor, type MessageFields } from "@/lib/whatsapp/layout";

const f: MessageFields = { phoneE164: "+923001234567", phoneLocal: "0300-1234567", firstName: "Ali", fullName: "Ali Khan", customerId: "c1", lastProduct: "Ghee 1kg", dueOn: "2026-10-30" };

describe("layout", () => {
  it("the default layout is valid", () => {
    expect(validateLayout(DEFAULT_LAYOUT).ok).toBe(true);
  });
  it.each([
    ["PHONE_E164", "+923001234567"],
    ["PHONE_E164_NO_PLUS", "923001234567"],
    ["PHONE_LOCAL", "0300-1234567"],
    ["FIRST_NAME", "Ali"],
    ["FULL_NAME", "Ali Khan"],
    ["CUSTOMER_ID", "c1"],
    ["LAST_PRODUCT", "Ghee 1kg"],
    ["DUE_ON", "2026-10-30"],
  ] as const)("source %s", (source, expected) => {
    expect(valueFor({ header: "x", source }, f)).toBe(expected);
  });
  it("fixed text and missing values", () => {
    expect(valueFor({ header: "T", source: "FIXED", fixedText: "tpl" }, f)).toBe("tpl");
    expect(valueFor({ header: "P", source: "LAST_PRODUCT" }, { ...f, lastProduct: null })).toBe("");
  });
  it("renders a row in column order", () => {
    expect(renderRow(DEFAULT_LAYOUT, f)).toEqual(["+923001234567", "Ali", "c1", "reorder_reminder"]);
  });
  it("rejects bad layouts", () => {
    const col = { header: "Phone", source: "PHONE_E164" };
    expect(validateLayout(null).ok).toBe(false);
    expect(validateLayout({ format: "PDF", columns: [col] }).ok).toBe(false);
    expect(validateLayout({ format: "CSV", columns: [] }).ok).toBe(false);
    expect(validateLayout({ format: "CSV", columns: [{ header: "Name", source: "FIRST_NAME" }] }).ok).toBe(false);
    expect(validateLayout({ format: "CSV", columns: [col, { header: "phone", source: "FIRST_NAME" }] }).ok).toBe(false);
    expect(validateLayout({ format: "CSV", columns: [col, { header: "X", source: "NOPE" }] }).ok).toBe(false);
    expect(validateLayout({ format: "CSV", columns: [col, { header: "X", source: "FIXED" }] }).ok).toBe(false);
    expect(validateLayout({ format: "CSV", columns: [{ header: "", source: "PHONE_E164" }] }).ok).toBe(false);
  });
  it("allows 20 columns, not 21", () => {
    const many = (n: number) => ({ format: "XLSX", columns: Array.from({ length: n }, (_, i) => ({ header: `c${i}`, source: i === 0 ? "PHONE_E164" : "FIRST_NAME" })) });
    expect(validateLayout(many(20)).ok).toBe(true);
    expect(validateLayout(many(21)).ok).toBe(false);
  });
  it("first name", () => {
    expect(firstNameOf("  Ali  Khan ")).toBe("Ali");
    expect(firstNameOf("Ali")).toBe("Ali");
  });
});
