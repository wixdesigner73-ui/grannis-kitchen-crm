import { describe, expect, it } from "vitest";
import { exclusionKey, extractPhones, planExclusions } from "@/lib/whatsapp/exclusions";

describe("extractPhones", () => {
  it("finds the phone column by header", () => {
    const r = extractPhones(["Name", "Contact Number"], [["A", "0300-1111111"], ["B", "03002222222"]]);
    expect(r).toEqual({ ok: true, values: ["0300-1111111", "03002222222"] });
  });
  it("accepts a bare list of numbers with no header", () => {
    const r = extractPhones(["03001111111"], [["03002222222"]]);
    expect(r).toEqual({ ok: true, values: ["03001111111", "03002222222"] });
  });
  it("refuses a file with no phone column", () => {
    expect(extractPhones(["Name", "City"], [["A", "B"]]).ok).toBe(false);
  });
});

describe("planExclusions", () => {
  const known = new Map([
    ["+923001111111", "c1"],
    ["+923002222222", "c2"],
    ["+923003333333", "c3"],
  ]);
  it("sorts rows into matched, already, unmatched, invalid", () => {
    const plan = planExclusions(["0300-1111111", "03002222222", "03004444444", "12", "03003333333"], known, new Set(["c2"]));
    expect(plan.total).toBe(5);
    expect(plan.matched.map((m) => m.customerId)).toEqual(["c1", "c3"]);
    expect(plan.already).toBe(1);
    expect(plan.unmatched).toEqual(["+923004444444"]);
    expect(plan.invalid).toHaveLength(1);
  });
  it("a number repeated in the file counts once", () => {
    const plan = planExclusions(["03001111111", "+92 300 1111111", "0300-1111111"], known, new Set());
    expect(plan.matched).toHaveLength(1);
    expect(plan.duplicatesInFile).toBe(2);
  });
  it("blank rows are ignored", () => {
    const plan = planExclusions(["", null, undefined, "  "], known, new Set());
    expect(plan.total).toBe(0);
  });
  it("the unique key is per customer", () => {
    expect(exclusionKey("c1")).toBe("c1:EXCLUDE");
  });
});
