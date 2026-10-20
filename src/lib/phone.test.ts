import { describe, expect, it } from "vitest";
import { isValidPhone, localFromE164, normalizePhone, resolvePhoneChange } from "@/lib/phone";

const valid = (raw: unknown) => {
  const result = normalizePhone(raw);
  if (result.status !== "VALID") throw new Error(`expected VALID for ${String(raw)}, got ${result.issue}`);
  return result;
};
const issue = (raw: unknown) => {
  const result = normalizePhone(raw);
  return result.status === "INVALID" ? result.issue : "VALID";
};

describe("accepted formats all become +923XXXXXXXXX", () => {
  it.each([
    "0301-1234567",
    "03011234567",
    "0301 1234567",
    "0301.1234567",
    "(0301) 123-4567",
    "+92 301 1234567",
    "+92-301-1234567",
    "+923011234567",
    "923011234567",
    "92 301 1234567",
    "0092 301 1234567",
    "00923011234567",
    "  0301-1234567  ",
    "\t0301-1234567\n",
  ])("%j", (raw) => {
    const r = valid(raw);
    expect(r.e164).toBe("+923011234567");
    expect(r.local).toBe("0301-1234567");
    expect(r.repaired).toBeNull();
  });

  it("works for other mobile prefixes", () => {
    expect(valid("0345-9876543").e164).toBe("+923459876543");
    expect(valid("0333 1112223").local).toBe("0333-1112223");
    expect(valid("03001234567").e164).toBe("+923001234567");
  });

  it("converts Arabic-Indic and Persian digits exactly", () => {
    expect(valid("٠٣٠١١٢٣٤٥٦٧").e164).toBe("+923011234567"); // Arabic-Indic
    expect(valid("۰۳۰۱-۱۲۳۴۵۶۷").e164).toBe("+923011234567"); // Persian
  });

  it("converts full-width digits", () => {
    expect(valid("０３０１１２３４５６７").e164).toBe("+923011234567");
  });

  it("accepts a spreadsheet number value", () => {
    expect(valid(3011234567).repaired).toBe("LEADING_ZERO");
    expect(valid(923011234567).e164).toBe("+923011234567");
  });
});

describe("accept and flag: Excel dropped the leading zero (Q5)", () => {
  it.each(["3011234567", "301 1234567", "301-1234567", "3011234567.0", "3011234567.00"])("%j", (raw) => {
    const r = valid(raw);
    expect(r.e164).toBe("+923011234567");
    expect(r.repaired).toBe("LEADING_ZERO");
  });
});

describe("rejected, never guessed", () => {
  it.each([
    ["", "EMPTY"],
    ["   ", "EMPTY"],
    [null, "EMPTY"],
    [undefined, "EMPTY"],
    ["---", "EMPTY"],
    ["abc", "NON_NUMERIC"],
    ["0301-123456x", "NON_NUMERIC"],
    ["0301 1234567 ext 12", "NON_NUMERIC"],
    ["call me", "NON_NUMERIC"],
    ["N/A", "NON_NUMERIC"],
    [{}, "NON_NUMERIC"],
    [Number.NaN, "NON_NUMERIC"],
    ["3.01E+09", "SCIENTIFIC_NOTATION"],
    ["3.011234567e9", "SCIENTIFIC_NOTATION"],
    ["9.23011234567E+11", "SCIENTIFIC_NOTATION"],
    ["0301-1234567, 0302-7654321", "MULTIPLE_NUMBERS"],
    ["0301-1234567 / 0302-7654321", "MULTIPLE_NUMBERS"],
    ["0301-1234567 or 0302-7654321", "MULTIPLE_NUMBERS"],
    ["0301-1234567;0302-7654321", "MULTIPLE_NUMBERS"],
    ["03011234567\n03027654321", "MULTIPLE_NUMBERS"],
    ["0301-12345", "TOO_SHORT"],
    ["301123", "TOO_SHORT"],
    ["0301-123456789", "TOO_LONG"],
    ["+92 301 12345678", "TOO_LONG"],
    ["30112345678", "TOO_LONG"],
    ["042-35761234", "NOT_MOBILE"], // Lahore landline
    ["021-34567890", "NOT_MOBILE"], // Karachi landline
    ["0421234567", "TOO_SHORT"], // 9 digits after the 0: not a full number
    ["+92 42 35761234", "NOT_MOBILE"],
    ["+44 7911 123456", "FOREIGN_NUMBER"],
    ["+971 50 1234567", "FOREIGN_NUMBER"],
    ["3333333333", "REPEATED_DIGITS"],
    ["03333333333", "REPEATED_DIGITS"],
    ["+92 0301 1234567", "EXTRA_ZERO_AFTER_COUNTRY_CODE"],
    ["0092 0301 1234567", "EXTRA_ZERO_AFTER_COUNTRY_CODE"],
    ["+92 03011234567", "EXTRA_ZERO_AFTER_COUNTRY_CODE"],
  ])("%j -> %s", (raw, expected) => {
    expect(issue(raw)).toBe(expected);
  });

  it("only ten identical digits count as repeated (3 followed by zeros is a real-looking number)", () => {
    expect(issue("0300-0000000")).toBe("VALID");
  });
});

describe("rules that do not depend on formatting", () => {
  it("a number starting with 0 and a non-3 digit is not a mobile", () => {
    expect(issue("0201-1234567")).toBe("NOT_MOBILE");
    expect(issue("0901-1234567")).toBe("NOT_MOBILE");
  });

  it("is deterministic and has no side effects", () => {
    const a = normalizePhone("0301-1234567");
    const b = normalizePhone("0301-1234567");
    expect(a).toEqual(b);
  });

  it("different spellings of one number give the same identity", () => {
    const spellings = ["0301-1234567", "+923011234567", "92 301 1234567", "3011234567", "0092-301-1234567"];
    expect(new Set(spellings.map((s) => valid(s).e164)).size).toBe(1);
  });

  it("isValidPhone narrows the type", () => {
    expect(isValidPhone(normalizePhone("0301-1234567"))).toBe(true);
    expect(isValidPhone(normalizePhone("abc"))).toBe(false);
  });
});

describe("localFromE164 (same format as the migration backfill)", () => {
  it("converts a valid E.164 number", () => {
    expect(localFromE164("+923011234567")).toBe("0301-1234567");
    expect(localFromE164("+923459876543")).toBe("0345-9876543");
  });
  it.each(["", "+92301123456", "+9230112345678", "+442071234567", "923011234567", "+922011234567"])("returns null for %j", (value) => {
    expect(localFromE164(value)).toBeNull();
  });
});

describe("resolvePhoneChange (editing a customer)", () => {
  it("leaves an unchanged phone alone, even an old landline", () => {
    expect(resolvePhoneChange("021-34567890", "021-34567890")).toEqual({ kind: "UNCHANGED" });
    expect(resolvePhoneChange("0301-1234567", " 0301-1234567 ")).toEqual({ kind: "UNCHANGED" });
  });

  it("validates a changed phone", () => {
    const valid = resolvePhoneChange("0301-1234567", "0302-7654321");
    expect(valid).toMatchObject({ kind: "CHANGED", result: { status: "VALID", e164: "+923027654321" } });
    const bad = resolvePhoneChange("0301-1234567", "12345");
    expect(bad).toMatchObject({ kind: "CHANGED", result: { status: "INVALID", issue: "TOO_SHORT" } });
  });

  it("treats a different spelling of the same number as a change that stays valid", () => {
    const r = resolvePhoneChange("0301-1234567", "+92 301 1234567");
    expect(r).toMatchObject({ kind: "CHANGED", result: { status: "VALID", e164: "+923011234567", local: "0301-1234567" } });
  });
});
