import { describe, expect, it } from "vitest";
import { formatItems, revenueByAgent, totalClaimed } from "@/lib/team/revenue";

describe("claimed revenue", () => {
  const sales = [
    { agentId: "a", amount: 1000 },
    { agentId: "b", amount: 2500 },
    { agentId: "a", amount: 1800 },
  ];
  it("totals orders and revenue", () => {
    expect(totalClaimed(sales)).toEqual({ orders: 3, revenue: 5300 });
    expect(totalClaimed([])).toEqual({ orders: 0, revenue: 0 });
  });
  it("groups by agent, highest revenue first", () => {
    expect(revenueByAgent(sales)).toEqual([
      { agentId: "a", orders: 2, revenue: 2800 },
      { agentId: "b", orders: 1, revenue: 2500 },
    ]);
  });
  it("the agents add up to the total", () => {
    expect(revenueByAgent(sales).reduce((s, r) => s + r.revenue, 0)).toBe(totalClaimed(sales).revenue);
  });
});

describe("formatItems", () => {
  it("lists product names with quantities above one", () => {
    expect(formatItems([{ name: "Desi Ghee 1kg", quantity: 2 }, { name: "Honey", quantity: 1 }])).toBe("Desi Ghee 1kg x2, Honey");
  });
  it("shows a dash when there are no items", () => {
    expect(formatItems([])).toBe("-");
  });
});
