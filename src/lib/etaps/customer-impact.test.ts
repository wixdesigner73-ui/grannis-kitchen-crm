import { describe, expect, it } from "vitest";
import { buildOrder, type OrderRecord } from "@/lib/etaps/build-order";
import { changedFields, projectCustomerImpact, type ImpactCustomer } from "@/lib/etaps/customer-impact";
import { at, buildContext, etapsRow } from "@/lib/etaps/fixtures";
import type { OrderRowForTotals } from "@/lib/etaps/legacy-state";
import { computeCustomerAggregates } from "@/lib/ledger/aggregates";

const record = (over: Parameters<typeof etapsRow>[0] = {}): OrderRecord => {
  const r = buildOrder(etapsRow(over), buildContext());
  if (r.kind !== "ORDER") throw new Error("fixture must be an order");
  return r.record;
};

const legacyRow = (over: Partial<OrderRowForTotals> = {}): OrderRowForTotals => ({
  id: "L1",
  orderDate: at("2026-08-01"),
  totalAmount: 3000,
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

// The cache an up-to-date customer with that one legacy order would hold.
const cacheFor = (rows: OrderRowForTotals[]) => {
  const a = computeCustomerAggregates(rows.map((r) => ({ id: r.id, orderDate: r.orderDate, totalAmount: r.totalAmount, state: "DELIVERED" as const, isReplacement: false, isTest: false, isSynthetic: false })));
  return { totalOrders: a.totalOrders, lifetimeValue: a.lifetimeValue, averageReorderDays: a.averageReorderDays, expectedReorderDate: a.expectedReorderDate, deliverySuccessRate: a.deliverySuccessRate, hasOpenOrder: false };
};

const customer = (id: string, rows: OrderRowForTotals[], name = "Ayesha Fixture"): ImpactCustomer => ({ id, name, phone: "0300-1234567", cached: cacheFor(rows) });

describe("projectCustomerImpact", () => {
  it("a new phone is a new customer, not a change", () => {
    const impact = projectCustomerImpact({ customersByPhone: new Map(), ordersByCustomerId: new Map(), orderOverlays: new Map(), supersededOrderIds: new Set(), creates: [record()] });
    expect(impact).toMatchObject({ customersTouched: 1, newCustomers: 1, changedCustomers: 0, unchangedCustomers: 0 });
    expect(impact.biggest).toEqual([]);
  });

  it("a new order for an existing customer changes their totals", () => {
    const rows = [legacyRow()];
    const impact = projectCustomerImpact({
      customersByPhone: new Map([["+923001234567", customer("c1", rows)]]),
      ordersByCustomerId: new Map([["c1", rows]]),
      orderOverlays: new Map(),
      supersededOrderIds: new Set(),
      creates: [record({ total: 2750 })],
    });
    expect(impact.changedCustomers).toBe(1);
    expect(impact.biggest[0]).toMatchObject({ before: { totalOrders: 1, lifetimeValue: 3000 }, after: { totalOrders: 2, lifetimeValue: 5750 } });
    expect(impact.biggest[0].changed).toEqual(expect.arrayContaining(["totalOrders", "lifetimeValue"]));
  });

  it("a customer an upload touches but does not change is counted as unchanged", () => {
    const rows = [legacyRow()];
    const impact = projectCustomerImpact({
      customersByPhone: new Map([["+923001234567", customer("c1", rows)]]),
      ordersByCustomerId: new Map([["c1", rows]]),
      orderOverlays: new Map(),
      supersededOrderIds: new Set(),
      creates: [record({ total: 200, statusRaw: "Delivered" })], // a delivered replacement: never counted
    });
    expect(impact).toMatchObject({ changedCustomers: 0, unchangedCustomers: 1 });
  });

  it("an OPEN replacement still blocks contact, so it does change the customer's cached 'open order' flag", () => {
    const rows = [legacyRow()];
    const impact = projectCustomerImpact({
      customersByPhone: new Map([["+923001234567", customer("c1", rows)]]),
      ordersByCustomerId: new Map([["c1", rows]]),
      orderOverlays: new Map(),
      supersededOrderIds: new Set(),
      creates: [record({ total: 200 })],
    });
    expect(impact.biggest[0].changed).toEqual(["hasOpenOrder"]);
  });

  it("an edited total on a stored order changes the lifetime value", () => {
    const rows = [legacyRow({ id: "E1", invoiceNo: "#124500", state: "DELIVERED", totalAmount: 2750 })];
    const impact = projectCustomerImpact({
      customersByPhone: new Map([["+923001234567", customer("c1", rows)]]),
      ordersByCustomerId: new Map([["c1", rows]]),
      orderOverlays: new Map([["E1", { totalAmount: 3100 }]]),
      supersededOrderIds: new Set(),
      creates: [],
    });
    expect(impact.biggest[0]).toMatchObject({ before: { lifetimeValue: 2750 }, after: { lifetimeValue: 3100 } });
  });

  it("a superseded call-created order drops out of the totals", () => {
    const rows = [legacyRow(), legacyRow({ id: "S1", source: "SEED", orderDate: at("2026-10-10"), totalAmount: 1800 })];
    const impact = projectCustomerImpact({
      customersByPhone: new Map([["+923001234567", { id: "c1", name: "Ayesha Fixture", phone: "0300-1234567", cached: { ...cacheFor(rows), totalOrders: 2, lifetimeValue: 4800 } }]]),
      ordersByCustomerId: new Map([["c1", rows]]),
      orderOverlays: new Map(),
      supersededOrderIds: new Set(["S1"]),
      creates: [],
    });
    expect(impact.changedCustomers).toBe(1);
    expect(impact.biggest[0]).toMatchObject({ before: { totalOrders: 2, lifetimeValue: 4800 }, after: { totalOrders: 1, lifetimeValue: 3000 } });
  });

  it("lists the biggest changes first, and only the top N", () => {
    const customers = new Map<string, ImpactCustomer>();
    const orders = new Map<string, OrderRowForTotals[]>();
    const creates: OrderRecord[] = [];
    for (let i = 0; i < 30; i++) {
      const phone = `+92300${String(1000000 + i)}`;
      const rows = [legacyRow({ id: `L${i}`, totalAmount: 1000 })];
      customers.set(phone, { id: `c${i}`, name: `Customer ${i}`, phone: `0300-${1000000 + i}`, cached: cacheFor(rows) });
      orders.set(`c${i}`, rows);
      creates.push(record({ invoiceNo: `#${900 + i}`, phoneE164: phone, phoneRaw: phone, total: 1000 + i * 100 }));
    }
    const impact = projectCustomerImpact({ customersByPhone: customers, ordersByCustomerId: orders, orderOverlays: new Map(), supersededOrderIds: new Set(), creates }, { top: 5 });
    expect(impact.changedCustomers).toBe(30);
    expect(impact.biggest).toHaveLength(5);
    expect(impact.biggest[0].phone).toBe("+923001000029");
    expect(impact.biggest[0].after.lifetimeValue).toBeGreaterThan(impact.biggest[4].after.lifetimeValue);
  });
});

describe("changedFields", () => {
  const after = computeCustomerAggregates([]);
  it("is empty when nothing differs", () => {
    expect(changedFields({ totalOrders: 0, lifetimeValue: 0, averageReorderDays: null, expectedReorderDate: null, deliverySuccessRate: null, hasOpenOrder: false }, after)).toEqual([]);
  });
  it("names each differing field", () => {
    expect(changedFields({ totalOrders: 2, lifetimeValue: 10, averageReorderDays: 30, expectedReorderDate: at("2026-11-01"), deliverySuccessRate: 50, hasOpenOrder: true }, after).sort()).toEqual(
      ["averageReorderDays", "deliverySuccessRate", "expectedReorderDate", "hasOpenOrder", "lifetimeValue", "totalOrders"].sort()
    );
  });
});
