import { describe, expect, it } from "vitest";
import { instantFromKarachi, karachiDateKey } from "@/lib/time";
import { computeCustomerAggregates, isCountableOrder, type LedgerOrderInput } from "@/lib/ledger/aggregates";

const at = (key: string, minute = 600) => instantFromKarachi(key, minute);

let n = 0;
const order = (key: string, over: Partial<LedgerOrderInput> = {}): LedgerOrderInput => ({
  id: `o${++n}`,
  orderDate: at(key),
  totalAmount: 1000,
  state: "DELIVERED",
  isReplacement: false,
  isTest: false,
  isSynthetic: false,
  ...over,
});

describe("isCountableOrder", () => {
  it("a normal delivered or open order counts", () => {
    expect(isCountableOrder(order("2026-11-01"))).toBe(true);
    expect(isCountableOrder(order("2026-11-01", { state: "OPEN" }))).toBe(true);
    expect(isCountableOrder(order("2026-11-01", { state: "UNMAPPED" }))).toBe(true);
  });
  it.each([
    ["cancelled", { state: "CANCELLED" as const }],
    ["returned", { state: "RETURNED" as const }],
    ["replacement", { isReplacement: true }],
    ["test", { isTest: true }],
    ["synthetic", { isSynthetic: true }],
  ])("a %s order does not count", (_name, over) => {
    expect(isCountableOrder(order("2026-11-01", over))).toBe(false);
  });
});

describe("computeCustomerAggregates", () => {
  it("no orders gives empty numbers", () => {
    const a = computeCustomerAggregates([]);
    expect(a).toEqual({
      totalOrders: 0,
      purchases: 0,
      lifetimeValue: 0,
      averageOrderValue: 0,
      firstOrderDate: null,
      lastOrderDate: null,
      averageReorderDays: null,
      expectedReorderDate: null,
      deliverySuccessRate: null,
      lastOrderAnyDate: null,
      lastOrderState: null,
      hasOpenOrder: false,
    });
  });

  it("totals only countable orders", () => {
    const a = computeCustomerAggregates([
      order("2026-09-01", { totalAmount: 2000 }),
      order("2026-10-01", { totalAmount: 4000 }),
      order("2026-10-05", { totalAmount: 9000, state: "CANCELLED" }),
      order("2026-10-06", { totalAmount: 100, isReplacement: true }),
      order("2026-10-07", { totalAmount: 7000, isTest: true }),
    ]);
    expect(a.totalOrders).toBe(2);
    expect(a.lifetimeValue).toBe(6000);
    expect(a.averageOrderValue).toBe(3000);
    expect(karachiDateKey(a.firstOrderDate!)).toBe("2026-09-01");
    expect(karachiDateKey(a.lastOrderDate!)).toBe("2026-10-01");
  });

  it("one purchase has no reorder cycle yet", () => {
    const a = computeCustomerAggregates([order("2026-10-01")]);
    expect(a.averageReorderDays).toBeNull();
    expect(a.expectedReorderDate).toBeNull();
  });

  it("the cycle is the average gap between purchases", () => {
    const a = computeCustomerAggregates([order("2026-08-01"), order("2026-09-01"), order("2026-10-01")]);
    // 61 days across 2 gaps = 30.5 -> 31
    expect(a.purchases).toBe(3);
    expect(a.averageReorderDays).toBe(31);
    expect(karachiDateKey(a.expectedReorderDate!)).toBe("2026-11-01");
  });

  it("orders within 24 hours are one purchase for the cycle but both count as orders", () => {
    const day = at("2026-10-01");
    const a = computeCustomerAggregates([
      order("2026-09-01"),
      order("2026-10-01", { orderDate: day }),
      order("2026-10-01", { orderDate: new Date(day.getTime() + 2 * 3_600_000) }),
    ]);
    expect(a.totalOrders).toBe(3);
    expect(a.purchases).toBe(2);
    expect(a.averageReorderDays).toBe(30);
  });

  it("the expected date counts from the end of the last purchase", () => {
    const day = at("2026-10-01");
    const a = computeCustomerAggregates([
      order("2026-09-01"),
      order("2026-10-01", { orderDate: day }),
      order("2026-10-01", { orderDate: new Date(day.getTime() + 3_600_000) }),
    ]);
    expect(karachiDateKey(a.expectedReorderDate!)).toBe("2026-10-31");
  });

  it("delivery success rate = delivered / (delivered + returned)", () => {
    const a = computeCustomerAggregates([
      order("2026-09-01"),
      order("2026-09-10"),
      order("2026-09-20"),
      order("2026-10-01", { state: "RETURNED" }),
      order("2026-10-02", { state: "CANCELLED" }),
    ]);
    expect(a.deliverySuccessRate).toBe(75);
  });

  it("the rate ignores replacements, tests and call-created orders", () => {
    const a = computeCustomerAggregates([
      order("2026-09-01"),
      order("2026-09-02", { state: "RETURNED", isReplacement: true }),
      order("2026-09-03", { state: "RETURNED", isTest: true }),
      order("2026-09-04", { state: "RETURNED", isSynthetic: true }),
    ]);
    expect(a.deliverySuccessRate).toBe(100);
  });

  it("the rate is null with no delivered or returned orders", () => {
    expect(computeCustomerAggregates([order("2026-09-01", { state: "OPEN" })]).deliverySuccessRate).toBeNull();
  });

  it("contact rules see every real order, including cancelled ones", () => {
    const a = computeCustomerAggregates([
      order("2026-09-01"),
      order("2026-10-10", { state: "CANCELLED" }),
      order("2026-10-20", { isTest: true }),
    ]);
    expect(karachiDateKey(a.lastOrderAnyDate!)).toBe("2026-10-10");
    expect(a.lastOrderState).toBe("CANCELLED");
    expect(karachiDateKey(a.lastOrderDate!)).toBe("2026-09-01");
  });

  it("hasOpenOrder is true for open, shipped and unmapped orders", () => {
    expect(computeCustomerAggregates([order("2026-10-01", { state: "OPEN" })]).hasOpenOrder).toBe(true);
    expect(computeCustomerAggregates([order("2026-10-01", { state: "SHIPPED" })]).hasOpenOrder).toBe(true);
    expect(computeCustomerAggregates([order("2026-10-01", { state: "UNMAPPED" })]).hasOpenOrder).toBe(true);
    expect(computeCustomerAggregates([order("2026-10-01")]).hasOpenOrder).toBe(false);
  });

  it("an open test order does not block the customer", () => {
    expect(computeCustomerAggregates([order("2026-10-01", { state: "OPEN", isTest: true })]).hasOpenOrder).toBe(false);
  });

  it("does not depend on the input order", () => {
    const orders = [order("2026-08-01"), order("2026-09-01"), order("2026-10-01")];
    expect(computeCustomerAggregates([...orders].reverse())).toEqual(computeCustomerAggregates(orders));
  });
});
