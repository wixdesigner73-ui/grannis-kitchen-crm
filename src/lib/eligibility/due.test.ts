import { describe, expect, it } from "vitest";
import { isDueForReorder } from "@/lib/eligibility/due";
import type { OrderFact } from "@/lib/eligibility/types";
import { instantFromKarachi } from "@/lib/time";

const at = (key: string, hour = 10) => instantFromKarachi(key, hour * 60);
const config = { finalStatusBufferDays: 17, firstReorderDays: 30 };
let n = 0;
const order = (key: string, over: Partial<OrderFact> = {}): OrderFact => ({
  id: `o${++n}`, orderDate: at(key), state: "DELIVERED", isReplacement: false, isSynthetic: false, deliveredAt: null, total: 3000, channel: "WEBSITE", invoiceNo: "#1", ...over,
});

describe("no purchase", () => {
  it("nothing to time", () => {
    expect(isDueForReorder([], at("2026-11-30"), config)).toMatchObject({ due: false, reason: "NO_PURCHASE" });
  });
  it("cancelled, returned, replacement and agent-recorded orders are not purchases", () => {
    const orders = [order("2026-09-01", { state: "CANCELLED" }), order("2026-09-02", { state: "RETURNED" }), order("2026-09-03", { isReplacement: true }), order("2026-09-04", { isSynthetic: true })];
    expect(isDueForReorder(orders, at("2026-11-30"), config).reason).toBe("NO_PURCHASE");
  });
});

describe("settling (final status AND 17 days, from the delivery date when known)", () => {
  it("an open order is not settled", () => {
    const r = isDueForReorder([order("2026-09-01", { state: "OPEN" })], at("2026-11-30"), config);
    expect(r).toMatchObject({ due: false, reason: "NOT_SETTLED" });
    expect(r.detail).toContain("still open");
  });
  it("a delivered order younger than 17 days is not settled, and says when timing starts", () => {
    const r = isDueForReorder([order("2026-11-20")], at("2026-11-30"), config);
    expect(r).toMatchObject({ due: false, reason: "NOT_SETTLED" });
    expect(r.detail).toContain("2026-12-07");
  });
  it("settles exactly on day 17", () => {
    expect(isDueForReorder([order("2026-11-13")], at("2026-11-30"), config).reason).not.toBe("NOT_SETTLED");
    expect(isDueForReorder([order("2026-11-14")], at("2026-11-30"), config).reason).toBe("NOT_SETTLED");
  });
  it("counts from the real delivery date", () => {
    const o = order("2026-09-01", { deliveredAt: at("2026-11-25") });
    expect(isDueForReorder([o], at("2026-11-30"), config).reason).toBe("NOT_SETTLED");
  });
  it("an unknown status never settles", () => {
    expect(isDueForReorder([order("2026-09-01", { state: "UNMAPPED" })], at("2026-11-30"), config).reason).toBe("NOT_SETTLED");
  });
});

describe("one purchase: first reorder after N days from delivery", () => {
  it("not yet due before the first-reorder day", () => {
    const r = isDueForReorder([order("2026-11-01")], at("2026-11-30"), config);
    expect(r).toMatchObject({ due: false, reason: "NOT_YET_DUE", basis: "FIRST_REORDER", dueOn: "2026-12-01", cycleDays: null });
  });
  it("due on that day and after", () => {
    expect(isDueForReorder([order("2026-11-01")], at("2026-12-01"), config)).toMatchObject({ due: true, reason: "DUE" });
    expect(isDueForReorder([order("2026-11-01")], at("2026-12-20"), config).due).toBe(true);
  });
  it("counted from the delivery date, not the order date", () => {
    const o = order("2026-10-01", { deliveredAt: at("2026-10-10") });
    expect(isDueForReorder([o], at("2026-11-30"), config).dueOn).toBe("2026-11-09");
  });
  it("the length is a setting", () => {
    expect(isDueForReorder([order("2026-11-01")], at("2026-11-30"), { ...config, firstReorderDays: 20 }).due).toBe(true);
  });
});

describe("two or more purchases: their own cycle", () => {
  const orders = [order("2026-07-01"), order("2026-08-01"), order("2026-09-01")]; // about every 31 days
  it("the cycle is the average gap between purchases", () => {
    const r = isDueForReorder(orders, at("2026-09-30"), config);
    expect(r).toMatchObject({ basis: "CYCLE", cycleDays: 31, dueOn: "2026-10-02", due: false });
  });
  it("due once that many days have passed since the last purchase", () => {
    expect(isDueForReorder(orders, at("2026-10-02"), config).due).toBe(true);
  });
  it("orders within 24 hours are one purchase", () => {
    const same = [order("2026-08-01"), order("2026-09-01"), order("2026-09-01", { orderDate: at("2026-09-01", 15) })];
    expect(isDueForReorder(same, at("2026-12-01"), config)).toMatchObject({ cycleDays: 31 });
  });
  it("a delivered replacement does not reset the timing", () => {
    const withReplacement = [...orders, order("2026-09-20", { isReplacement: true })];
    expect(isDueForReorder(withReplacement, at("2026-10-02"), config)).toMatchObject({ due: true, dueOn: "2026-10-02" });
  });
  it("a cancelled order after the last purchase does not reset the timing either", () => {
    const withCancelled = [...orders, order("2026-09-25", { state: "CANCELLED" })];
    expect(isDueForReorder(withCancelled, at("2026-10-02"), config).due).toBe(true);
  });
  it("a purchase still open blocks the timing", () => {
    expect(isDueForReorder([...orders, order("2026-09-28", { state: "SHIPPED" })], at("2026-12-01"), config).reason).toBe("NOT_SETTLED");
  });
});
