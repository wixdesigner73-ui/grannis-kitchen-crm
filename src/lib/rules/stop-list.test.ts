import { describe, expect, it } from "vitest";
import { activeKeyFor, csvCell, isStopReason, planSwitchOn, stopListCsv } from "@/lib/rules/stop-list";

describe("activeKeyFor", () => {
  it("is customer plus reason, so one active entry per customer and reason", () => {
    expect(activeKeyFor("c1", "COMPLAINT")).toBe("c1:COMPLAINT");
    expect(activeKeyFor("c1", "COMPLAINT")).not.toBe(activeKeyFor("c1", "WRONG_NUMBER"));
  });
});

describe("isStopReason", () => {
  it("accepts the four reasons only", () => {
    for (const r of ["DONT_CALL_AGAIN", "COMPLAINT", "WRONG_NUMBER", "WHATSAPP_STOP"]) expect(isStopReason(r)).toBe(true);
    expect(isStopReason("OTHER")).toBe(false);
    expect(isStopReason(null)).toBe(false);
  });
});

describe("planSwitchOn", () => {
  const rules = ["NEW", "NO_ANSWER", "DO_NOT_CALL_AGAIN"];
  it("adds the two new rules and one Stop list entry per blacklisted customer", () => {
    const plan = planSwitchOn({ existingRuleKeys: rules, blacklistedCustomerIds: ["a", "b"], activeDontCallCustomerIds: [] });
    expect(plan.rulesToInsert.map((r) => r.key)).toEqual(["WRONG_NUMBER", "COMPLAINT"]);
    expect(plan.entriesToInsert.map((e) => [e.customerId, e.reason, e.source, e.activeKey])).toEqual([
      ["a", "DONT_CALL_AGAIN", "MIGRATED", "a:DONT_CALL_AGAIN"],
      ["b", "DONT_CALL_AGAIN", "MIGRATED", "b:DONT_CALL_AGAIN"],
    ]);
    expect(plan.alreadyThere).toBe(0);
  });
  it("is safe to run twice: what is already there is not added again", () => {
    const plan = planSwitchOn({ existingRuleKeys: [...rules, "WRONG_NUMBER", "COMPLAINT"], blacklistedCustomerIds: ["a", "b"], activeDontCallCustomerIds: ["a", "b"] });
    expect(plan.rulesToInsert).toEqual([]);
    expect(plan.entriesToInsert).toEqual([]);
    expect(plan.alreadyThere).toBe(2);
  });
  it("adds only the missing ones", () => {
    const plan = planSwitchOn({ existingRuleKeys: [...rules, "COMPLAINT"], blacklistedCustomerIds: ["a", "b", "c"], activeDontCallCustomerIds: ["b"] });
    expect(plan.rulesToInsert.map((r) => r.key)).toEqual(["WRONG_NUMBER"]);
    expect(plan.entriesToInsert.map((e) => e.customerId)).toEqual(["a", "c"]);
    expect(plan.alreadyThere).toBe(1);
  });
  it("counts a customer listed twice once", () => {
    const plan = planSwitchOn({ existingRuleKeys: rules, blacklistedCustomerIds: ["a", "a"], activeDontCallCustomerIds: [] });
    expect(plan.entriesToInsert).toHaveLength(1);
  });
  it("with nobody blacklisted there are no entries (and nobody is unblocked)", () => {
    expect(planSwitchOn({ existingRuleKeys: rules, blacklistedCustomerIds: [], activeDontCallCustomerIds: ["x"] }).entriesToInsert).toEqual([]);
  });
});

describe("csvCell", () => {
  it("quotes commas, quotes and line breaks", () => {
    expect(csvCell("a,b")).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell("two\nlines")).toBe('"two\nlines"');
  });
  it("defuses a formula so Excel does not run it", () => {
    expect(csvCell("=HYPERLINK(\"http://x\")")).toBe("\"'=HYPERLINK(\"\"http://x\"\")\"");
    expect(csvCell("+923001234567")).toBe("'+923001234567");
    expect(csvCell("-1")).toBe("'-1");
    expect(csvCell("@SUM(A1)")).toBe("'@SUM(A1)");
  });
  it("empty values are empty and plain text is unchanged", () => {
    expect(csvCell(null)).toBe("");
    expect(csvCell(undefined)).toBe("");
    expect(csvCell("Ayesha Khan")).toBe("Ayesha Khan");
  });
});

describe("stopListCsv", () => {
  const rows = [
    { name: "Ayesha Khan", phone: "0300-1234567", reason: "COMPLAINT" as const, note: "damaged pack, refund asked", source: "DISPOSITION", addedAt: new Date("2026-10-20T10:00:00Z"), addedBy: "Agent 1" },
    { name: "=cmd", phone: "0301-7654321", reason: "WRONG_NUMBER" as const, note: null, source: "MIGRATED", addedAt: new Date("2026-10-21T10:00:00Z"), addedBy: null },
  ];
  it("starts with a byte-order mark and a header, and uses plain reason names", () => {
    const csv = stopListCsv(rows);
    expect(csv.startsWith("﻿Name,Phone,Reason,Note,Source,Added at (UTC),Added by\r\n")).toBe(true);
    expect(csv).toContain("Complaint / issue with last order");
    expect(csv).toContain('"damaged pack, refund asked"');
  });
  it("defuses a formula in a name", () => {
    expect(stopListCsv(rows)).toContain("'=cmd");
  });
  it("an empty list is just the header", () => {
    expect(stopListCsv([]).split("\r\n").filter(Boolean)).toHaveLength(1);
  });
});
