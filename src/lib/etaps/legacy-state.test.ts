import { describe, expect, it } from "vitest";
import { computeCustomerAggregates } from "@/lib/ledger/aggregates";
import { legacyDeliveryState, toLedgerOrderInput, type OrderRowForTotals } from "@/lib/etaps/legacy-state";
import { at } from "@/lib/etaps/fixtures";

const row = (over: Partial<OrderRowForTotals> = {}): OrderRowForTotals => ({
  id: "o1",
  orderDate: at("2026-09-10"),
  totalAmount: 2000,
  invoiceNo: null,
  state: "UNMAPPED",
  deliveryStatus: "DELIVERED",
  source: "CSV",
  isSynthetic: false,
  isTest: false,
  isReplacement: false,
  deliveredAt: null,
  supersededById: null,
  ...over,
});

describe("legacyDeliveryState", () => {
  it.each([
    ["DELIVERED", "DELIVERED"],
    ["delivered", "DELIVERED"],
    ["fulfilled", "DELIVERED"],
    ["unfulfilled", "OPEN"],
    ["partial", "OPEN"],
    ["RETURNED", "RETURNED"],
    ["Returned to origin", "RETURNED"],
    ["cancelled", "CANCELLED"],
    ["something new", "DELIVERED"],
    ["", "DELIVERED"],
    [null, "DELIVERED"],
  ])("%j -> %s", (input, expected) => expect(legacyDeliveryState(input)).toBe(expected));
});

describe("toLedgerOrderInput", () => {
  it("an old imported order uses its delivery text, not the default UNMAPPED state", () => {
    expect(toLedgerOrderInput(row())?.state).toBe("DELIVERED");
  });
  it("an etaps order uses its own state", () => {
    expect(toLedgerOrderInput(row({ invoiceNo: "#124500", state: "SHIPPED" }))?.state).toBe("SHIPPED");
  });
  it("an agent's Ordered-outcome order (SEED) is treated as synthetic", () => {
    expect(toLedgerOrderInput(row({ source: "SEED" }))?.isSynthetic).toBe(true);
  });
  it("a superseded order is left out", () => {
    expect(toLedgerOrderInput(row({ supersededById: "x" }))).toBeNull();
  });
  it("totals: an old customer with a SEED order and a superseded one counts only the real sale", () => {
    const orders = [
      row({ id: "a", totalAmount: 3000 }),
      row({ id: "b", source: "SEED", totalAmount: 1800, orderDate: at("2026-10-01") }),
      row({ id: "c", totalAmount: 2500, supersededById: "etaps1", orderDate: at("2026-10-05") }),
    ]
      .map(toLedgerOrderInput)
      .filter((o) => o !== null);
    const totals = computeCustomerAggregates(orders);
    expect(totals.totalOrders).toBe(1);
    expect(totals.lifetimeValue).toBe(3000);
    expect(totals.hasOpenOrder).toBe(false);
  });
  it("an old customer is not 'open' just because the new columns hold defaults", () => {
    const totals = computeCustomerAggregates([toLedgerOrderInput(row())!]);
    expect(totals.hasOpenOrder).toBe(false);
  });
});
