import { describe, expect, it } from "vitest";
import { tieBreak, type TieLegacy, type TieSale } from "@/lib/history/tie-break";

const P = "+923001111111";
const at = (hhmm: string, day = "2026-05-01") => new Date(`${day}T${hhmm}:00Z`); // 05:00Z = 10:00 Karachi
const L = (id: string, hhmm: string, total = 4000, extra: Partial<TieLegacy> = {}): TieLegacy => ({ id, phone: P, orderDate: at(hhmm), total, isCallCreated: false, ...extra });
const S = (invoiceNo: string, hhmm: string, cancelled = false, total = 4000): TieSale => ({ invoiceNo, phone: P, orderDate: at(hhmm), total, cancelled });

describe("tie-break", () => {
  it("(a) one older order, a cancelled and a non-cancelled invoice: takes the non-cancelled one", () => {
    const r = tieBreak([L("o1", "05:00")], [S("#1", "04:00", true), S("#2", "05:30", false)]);
    expect(r.pairs).toEqual([{ legacyOrderId: "o1", invoiceNo: "#2", rule: "NON_CANCELLED" }]);
    expect(r.left).toEqual([]);
  });
  it("(b) k older orders and k invoices pair one-to-one in time order", () => {
    const r = tieBreak([L("o2", "06:00"), L("o1", "05:00")], [S("#9", "06:10"), S("#8", "05:10")]);
    expect(r.pairs).toEqual([{ legacyOrderId: "o1", invoiceNo: "#8", rule: "TIME_ORDER" }, { legacyOrderId: "o2", invoiceNo: "#9", rule: "TIME_ORDER" }]);
  });
  it("(b) wins over (a) when the counts are equal, even with a cancelled invoice", () => {
    const r = tieBreak([L("o1", "05:00"), L("o2", "06:00")], [S("#1", "05:10", true), S("#2", "06:10")]);
    expect(r.pairs.map((p) => [p.legacyOrderId, p.invoiceNo])).toEqual([["o1", "#1"], ["o2", "#2"]]);
  });
  it("leaves it alone when the counts do not fit", () => {
    const r = tieBreak([L("o1", "05:00"), L("o2", "06:00")], [S("#1", "05:10"), S("#2", "05:20"), S("#3", "05:30")]);
    expect(r.pairs).toEqual([]);
    expect(r.left.sort()).toEqual(["o1", "o2"]);
  });
  it("never adopts one invoice twice, and not one already taken", () => {
    const r = tieBreak([L("o1", "05:00")], [S("#1", "04:00", true), S("#2", "05:30")], new Set(["#2"]));
    expect(r.pairs.map((p) => p.invoiceNo)).toEqual(["#1"]); // #2 is not offered again
    const again = tieBreak([L("o1", "05:00"), L("o2", "05:05")], [S("#5", "05:10"), S("#6", "05:20")], new Set(["#5"]));
    const used = again.pairs.map((p) => p.invoiceNo);
    expect(new Set(used).size).toBe(used.length);
    expect(used).not.toContain("#5");
  });
  it("different phone, day or total is a different group", () => {
    const r = tieBreak([L("o1", "05:00")], [S("#1", "05:10", false, 4100), { ...S("#2", "05:10"), phone: "+923009999999" }]);
    expect(r.pairs).toEqual([]);
  });
  it("a group with an agent sale is left alone", () => {
    const r = tieBreak([L("o1", "05:00", 4000, { isCallCreated: true }), L("o2", "06:00")], [S("#1", "05:10"), S("#2", "06:10")]);
    expect(r.pairs).toEqual([]);
  });
});
