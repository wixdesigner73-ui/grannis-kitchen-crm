import { describe, expect, it } from "vitest";
import { reviveRow } from "@/lib/etaps/resolve-held";
import { isMappableState, MAPPABLE_STATES } from "@/lib/etaps/status-words";
import { etapsRow } from "@/lib/etaps/fixtures";

describe("reviveRow", () => {
  it("turns a stored held row back into a row with real dates", () => {
    const original = etapsRow({ shippedAt: new Date("2026-10-17T10:00:00Z"), statusAt: null });
    const stored = JSON.parse(JSON.stringify(original)); // what the held-rows table keeps
    const revived = reviveRow(stored)!;
    expect(revived.orderDate).toEqual(original.orderDate);
    expect(revived.shippedAt).toEqual(original.shippedAt);
    expect(revived.deliveredAt).toBeNull();
    expect(revived.statusAt).toBeNull();
    expect(revived.invoiceNo).toBe(original.invoiceNo);
    expect(revived.total).toBe(original.total);
  });
  it("refuses a payload that is not a row", () => {
    expect(reviveRow(null)).toBeNull();
    expect(reviveRow("text")).toBeNull();
    expect(reviveRow({ test: true })).toBeNull();
    expect(reviveRow({ ...JSON.parse(JSON.stringify(etapsRow())), orderDate: "not a date" })).toBeNull();
    expect(reviveRow({ ...JSON.parse(JSON.stringify(etapsRow())), total: "2750" })).toBeNull();
  });
});

describe("isMappableState", () => {
  it("accepts the five real states and refuses UNMAPPED and anything else", () => {
    for (const s of MAPPABLE_STATES) expect(isMappableState(s)).toBe(true);
    expect(isMappableState("UNMAPPED")).toBe(false);
    expect(isMappableState("delivered")).toBe(false);
    expect(isMappableState(null)).toBe(false);
  });
});
