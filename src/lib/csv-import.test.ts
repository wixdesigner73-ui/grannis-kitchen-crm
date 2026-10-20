import { describe, expect, it } from "vitest";
import { normalizePhone, parseCustomerCsv } from "@/lib/csv-import";

describe("normalizePhone (legacy wrapper used by scripts)", () => {
  it("returns the local form of a valid mobile", () => {
    expect(normalizePhone("+92 301 1234567")).toBe("0301-1234567");
    expect(normalizePhone("03011234567")).toBe("0301-1234567");
  });
  it("returns null for anything else, including landlines the old rule accepted", () => {
    expect(normalizePhone("021-34567890")).toBeNull();
    expect(normalizePhone("abc")).toBeNull();
    expect(normalizePhone("")).toBeNull();
  });
});

describe("parseCustomerCsv", () => {
  const csv = [
    "Name,Phone,Email,City",
    "Ali Raza,0301-1234567,ali@example.com,Lahore",
    "Sara Ahmed,+92 302 7654321,,Karachi",
    "Bilal,3033334444,,Multan", // Excel dropped the leading 0
    "Same Person,92 301 1234567,,Lahore", // same number as Ali, different spelling
    "Landline,042-35761234,,Lahore",
    "No Phone,,,",
    ",0345-9876543,,", // no name
    "Two Numbers,\"0301-1111111, 0302-2222222\",,",
  ].join("\n");

  const result = parseCustomerCsv(csv);

  it("keeps valid rows with both the local form and the E.164 identity", () => {
    expect(result.valid.map((r) => [r.name, r.phone, r.phoneE164])).toEqual([
      ["Ali Raza", "0301-1234567", "+923011234567"],
      ["Sara Ahmed", "0302-7654321", "+923027654321"],
      ["Bilal", "0303-3334444", "+923033334444"],
    ]);
  });

  it("flags only the repaired number", () => {
    expect(result.valid.map((r) => r.phoneRepaired)).toEqual([false, false, true]);
  });

  it("treats a different spelling of the same number as a duplicate in the file", () => {
    expect(result.duplicatesInFile).toBe(1);
  });

  it("reports invalid rows with a reason and the spreadsheet row number", () => {
    expect(result.invalid.map((r) => r.row)).toEqual([6, 7, 8, 9]);
    expect(result.invalid[0].reason).toContain("Not a Pakistani mobile number");
    expect(result.invalid[1].reason).toBe("Missing phone");
    expect(result.invalid[2].reason).toBe("Missing name");
    expect(result.invalid[3].reason).toContain("More than one number");
  });

  it("refuses a file with more rows than allowed, without parsing the rows", () => {
    const rows = Array.from({ length: 6 }, (_, i) => `Person ${i},0301-00000${i}0`);
    const big = ["Name,Phone", ...rows].join("\n");
    expect(parseCustomerCsv(big, { maxRows: 5 })).toEqual({ valid: [], invalid: [], duplicatesInFile: 0, tooManyRows: true });
    expect(parseCustomerCsv(big, { maxRows: 6 }).tooManyRows).toBeUndefined();
  });

  it("returns nothing for an empty file", () => {
    expect(parseCustomerCsv("Name,Phone\n")).toEqual({ valid: [], invalid: [], duplicatesInFile: 0 });
  });
});
