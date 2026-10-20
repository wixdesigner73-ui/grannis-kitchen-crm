import { describe, expect, it } from "vitest";
import { instantFromKarachi } from "@/lib/time";
import { groupPurchases, groupStatus, type GroupableOrder } from "@/lib/ledger/purchase-groups";

const at = (key: string, minute = 600) => instantFromKarachi(key, minute);
const hoursLater = (d: Date, h: number) => new Date(d.getTime() + h * 3_600_000);

let n = 0;
const order = (over: Partial<GroupableOrder> & { orderDate: Date }): GroupableOrder => ({
  id: `o${++n}`,
  customerKey: "+923001234567",
  state: "DELIVERED",
  totalAmount: 1000,
  ...over,
});

describe("groupStatus", () => {
  it("any open order keeps the purchase open", () => {
    expect(groupStatus(["DELIVERED", "OPEN"])).toBe("OPEN");
  });
  it("shipped beats final states", () => {
    expect(groupStatus(["DELIVERED", "SHIPPED"])).toBe("SHIPPED");
  });
  it("open beats shipped", () => {
    expect(groupStatus(["SHIPPED", "OPEN"])).toBe("OPEN");
  });
  it("unmapped beats final states", () => {
    expect(groupStatus(["DELIVERED", "UNMAPPED"])).toBe("UNMAPPED");
  });
  it("all final: delivered, then returned, then cancelled", () => {
    expect(groupStatus(["CANCELLED", "DELIVERED", "RETURNED"])).toBe("DELIVERED");
    expect(groupStatus(["CANCELLED", "RETURNED"])).toBe("RETURNED");
    expect(groupStatus(["CANCELLED", "CANCELLED"])).toBe("CANCELLED");
  });
  it("an empty list is UNMAPPED", () => {
    expect(groupStatus([])).toBe("UNMAPPED");
  });
});

describe("groupPurchases", () => {
  it("one order is one group", () => {
    const groups = groupPurchases([order({ orderDate: at("2026-11-01") })]);
    expect(groups).toHaveLength(1);
    expect(groups[0].orders).toHaveLength(1);
  });

  it("two orders within 24 hours are one purchase", () => {
    const first = at("2026-11-01");
    const groups = groupPurchases([order({ orderDate: first }), order({ orderDate: hoursLater(first, 5) })]);
    expect(groups).toHaveLength(1);
    expect(groups[0].totalAmount).toBe(2000);
  });

  it("exactly 24 hours is still the same purchase; more is not", () => {
    const first = at("2026-11-01");
    expect(groupPurchases([order({ orderDate: first }), order({ orderDate: hoursLater(first, 24) })])).toHaveLength(1);
    expect(groupPurchases([order({ orderDate: first }), order({ orderDate: new Date(hoursLater(first, 24).getTime() + 60_000) })])).toHaveLength(2);
  });

  it("the window runs from the FIRST order, not a chain", () => {
    const first = at("2026-11-01");
    const groups = groupPurchases([
      order({ orderDate: first }),
      order({ orderDate: hoursLater(first, 20) }),
      order({ orderDate: hoursLater(first, 40) }),
    ]);
    expect(groups).toHaveLength(2);
    expect(groups[0].orders).toHaveLength(2);
    expect(groups[1].orders).toHaveLength(1);
  });

  it("input order does not matter", () => {
    const first = at("2026-11-01");
    const a = order({ orderDate: first });
    const b = order({ orderDate: hoursLater(first, 3) });
    expect(groupPurchases([b, a])[0].firstOrderDate).toEqual(first);
  });

  it("different customers never merge", () => {
    const first = at("2026-11-01");
    const groups = groupPurchases([
      order({ orderDate: first, customerKey: "+923001111111" }),
      order({ orderDate: hoursLater(first, 1), customerKey: "+923002222222" }),
    ]);
    expect(groups).toHaveLength(2);
    expect(groups.map((g) => g.customerKey)).toEqual(["+923001111111", "+923002222222"]);
  });

  it("replacements, tests and call-created orders are left out", () => {
    const first = at("2026-11-01");
    const groups = groupPurchases([
      order({ orderDate: first }),
      order({ orderDate: hoursLater(first, 1), isReplacement: true }),
      order({ orderDate: hoursLater(first, 2), isTest: true }),
      order({ orderDate: hoursLater(first, 3), isSynthetic: true }),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0].orders).toHaveLength(1);
  });

  it("a group of only excluded orders produces no group", () => {
    expect(groupPurchases([order({ orderDate: at("2026-11-01"), isTest: true })])).toEqual([]);
  });

  it("group status and last countable date", () => {
    const first = at("2026-11-01");
    const second = hoursLater(first, 4);
    const [group] = groupPurchases([
      order({ orderDate: first, state: "DELIVERED" }),
      order({ orderDate: second, state: "CANCELLED" }),
    ]);
    expect(group.status).toBe("DELIVERED");
    expect(group.lastCountableOrderDate).toEqual(first);
    expect(group.lastOrderDate).toEqual(second);
  });

  it("a group whose orders were all cancelled or returned has no countable date", () => {
    const [group] = groupPurchases([order({ orderDate: at("2026-11-01"), state: "RETURNED" })]);
    expect(group.lastCountableOrderDate).toBeNull();
    expect(group.status).toBe("RETURNED");
  });

  it("the window length is a parameter", () => {
    const first = at("2026-11-01");
    const orders = [order({ orderDate: first }), order({ orderDate: hoursLater(first, 30) })];
    expect(groupPurchases(orders)).toHaveLength(2);
    expect(groupPurchases(orders, { hours: 48 })).toHaveLength(1);
  });

  it("no orders, no groups", () => {
    expect(groupPurchases([])).toEqual([]);
  });
});
