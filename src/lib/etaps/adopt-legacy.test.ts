import { describe, expect, it } from "vitest";
import { adoptLegacyOrders, legacyKind, type IncomingSale, type LegacyOrder } from "@/lib/etaps/adopt-legacy";
import { at } from "@/lib/etaps/fixtures";

const PHONE = "+923001234567";
let n = 0;
const legacy = (over: Partial<LegacyOrder> = {}): LegacyOrder => ({
  id: `legacy${++n}`,
  customerPhoneE164: PHONE,
  orderDate: at("2026-09-10", 11 * 60),
  total: 2750,
  source: "CSV",
  isSynthetic: false,
  ...over,
});
const sale = (over: Partial<IncomingSale> = {}): IncomingSale => ({
  invoiceNo: "#124500",
  phoneE164: PHONE,
  orderDate: at("2026-09-10", 16 * 60),
  total: 2750,
  isReplacement: false,
  existingOrderId: null,
  ...over,
});

describe("legacyKind", () => {
  it("SEED and synthetic orders were created by a call outcome", () => {
    expect(legacyKind({ source: "SEED", isSynthetic: false })).toBe("CALL_CREATED");
    expect(legacyKind({ source: "CSV", isSynthetic: true })).toBe("CALL_CREATED");
  });
  it("file and Shopify imports are imported orders", () => {
    expect(legacyKind({ source: "CSV", isSynthetic: false })).toBe("IMPORTED");
    expect(legacyKind({ source: "SHOPIFY", isSynthetic: false })).toBe("IMPORTED");
  });
});

describe("adoptLegacyOrders: the exact rule", () => {
  it("same customer, same Karachi day, same total: an imported order adopts the invoice", () => {
    const l = legacy();
    const plan = adoptLegacyOrders([l], [sale()]);
    expect(plan.adopt).toEqual([{ legacyOrderId: l.id, invoiceNo: "#124500" }]);
    expect(plan.supersede).toEqual([]);
    expect(plan.unmatched).toEqual([]);
  });
  it("the time of day does not matter, the Karachi day does", () => {
    const late = legacy({ orderDate: at("2026-09-10", 23 * 60 + 59) });
    const early = legacy({ orderDate: at("2026-09-10", 0) });
    expect(adoptLegacyOrders([late], [sale()]).adopt).toHaveLength(1);
    expect(adoptLegacyOrders([early], [sale()]).adopt).toHaveLength(1);
  });
  it("one minute across midnight (Karachi) is a different day", () => {
    const plan = adoptLegacyOrders([legacy({ orderDate: at("2026-09-10", 23 * 60 + 59) })], [sale({ orderDate: at("2026-09-11", 1) })]);
    expect(plan.adopt).toEqual([]);
    expect(plan.unmatched).toHaveLength(1);
  });
  it("the total must match to the paisa: no tolerance", () => {
    expect(adoptLegacyOrders([legacy({ total: 2750.5 })], [sale({ total: 2750 })]).adopt).toEqual([]);
    expect(adoptLegacyOrders([legacy({ total: 2750.0 })], [sale({ total: 2750 })]).adopt).toHaveLength(1);
  });
  it("a different customer never matches", () => {
    expect(adoptLegacyOrders([legacy()], [sale({ phoneE164: "+923009998888" })]).adopt).toEqual([]);
  });
  it("a legacy order with no known phone never matches", () => {
    const plan = adoptLegacyOrders([legacy({ customerPhoneE164: null })], [sale()]);
    expect(plan.adopt).toEqual([]);
    expect(plan.unmatched).toHaveLength(1);
  });
  it("a replacement is not a sale and never absorbs an order", () => {
    expect(adoptLegacyOrders([legacy({ total: 200 })], [sale({ total: 200, isReplacement: true })]).adopt).toEqual([]);
  });
});

describe("adoptLegacyOrders: call-created orders are only superseded", () => {
  it("a SEED order is superseded by the etaps order, never adopted", () => {
    const l = legacy({ source: "SEED" });
    const plan = adoptLegacyOrders([l], [sale()]);
    expect(plan.adopt).toEqual([]);
    expect(plan.supersede).toEqual([{ legacyOrderId: l.id, invoiceNo: "#124500", byOrderId: null, kind: "CALL_CREATED" }]);
  });
  it("a synthetic order from another source is treated the same", () => {
    const plan = adoptLegacyOrders([legacy({ source: "CSV", isSynthetic: true })], [sale()]);
    expect(plan.adopt).toEqual([]);
    expect(plan.supersede).toHaveLength(1);
  });
  it("if the etaps order is already stored its id is given", () => {
    const plan = adoptLegacyOrders([legacy({ source: "SEED" })], [sale({ existingOrderId: "etaps1" })]);
    expect(plan.supersede[0].byOrderId).toBe("etaps1");
  });
  it("a call-created order that matches nothing is listed, never dropped", () => {
    const l = legacy({ source: "SEED", total: 4000 });
    const plan = adoptLegacyOrders([l], [sale()]);
    expect(plan.unmatched).toEqual([{ legacyOrderId: l.id, kind: "CALL_CREATED", nearMisses: ["#124500"] }]);
    expect(plan.supersede).toEqual([]);
  });
});

describe("adoptLegacyOrders: an imported order whose invoice already exists", () => {
  it("is superseded by the stored etaps order instead of adopting a taken invoice number", () => {
    const l = legacy();
    const plan = adoptLegacyOrders([l], [sale({ existingOrderId: "etaps1" })]);
    expect(plan.adopt).toEqual([]);
    expect(plan.supersede).toEqual([{ legacyOrderId: l.id, invoiceNo: "#124500", byOrderId: "etaps1", kind: "IMPORTED" }]);
  });
});

describe("adoptLegacyOrders: ambiguous and unmatched are listed for the manager", () => {
  it("two etaps rows that fit one legacy order: ambiguous, nothing applied", () => {
    const l = legacy();
    const plan = adoptLegacyOrders([l], [sale(), sale({ invoiceNo: "2026/11444" })]);
    expect(plan.ambiguous).toEqual([{ legacyOrderId: l.id, invoices: ["#124500", "2026/11444"] }]);
    expect(plan.adopt).toEqual([]);
  });
  it("two legacy orders that fit one etaps row: both ambiguous, nothing applied", () => {
    const a = legacy();
    const b = legacy();
    const plan = adoptLegacyOrders([a, b], [sale()]);
    expect(plan.ambiguous.map((x) => x.legacyOrderId)).toEqual([a.id, b.id]);
    expect(plan.adopt).toEqual([]);
    expect(plan.supersede).toEqual([]);
  });
  it("a SEED and a CSV order for the same sale are ambiguous (the manager decides)", () => {
    const plan = adoptLegacyOrders([legacy(), legacy({ source: "SEED" })], [sale()]);
    expect(plan.ambiguous).toHaveLength(2);
    expect(plan.adopt).toEqual([]);
  });
  it("near misses: same customer and day, another total", () => {
    const l = legacy({ total: 2600 });
    const plan = adoptLegacyOrders([l], [sale()]);
    expect(plan.unmatched[0].nearMisses).toEqual(["#124500"]);
  });
  it("near misses: same total, one day apart", () => {
    const l = legacy({ orderDate: at("2026-09-09", 11 * 60) });
    expect(adoptLegacyOrders([l], [sale()]).unmatched[0].nearMisses).toEqual(["#124500"]);
  });
  it("no near miss for a different customer or a week apart", () => {
    const plan = adoptLegacyOrders([legacy({ orderDate: at("2026-09-03") })], [sale(), sale({ invoiceNo: "x", phoneE164: "+923009998888" })]);
    expect(plan.unmatched[0].nearMisses).toEqual([]);
  });
  it("a plain unmatched legacy order with nothing in the file", () => {
    const l = legacy();
    expect(adoptLegacyOrders([l], [])).toEqual({ adopt: [], supersede: [], ambiguous: [], unmatched: [{ legacyOrderId: l.id, kind: "IMPORTED", nearMisses: [] }] });
  });
});

describe("adoptLegacyOrders: every legacy order lands in exactly one list", () => {
  it("a mixed batch", () => {
    const orders = [legacy(), legacy({ source: "SEED", orderDate: at("2026-09-12"), total: 1800 }), legacy({ total: 999 }), legacy({ orderDate: at("2026-09-15"), total: 500 })];
    const incoming = [sale(), sale({ invoiceNo: "2026/11500", orderDate: at("2026-09-12", 15 * 60), total: 1800 }), sale({ invoiceNo: "2026/11501", orderDate: at("2026-09-15"), total: 500 }), sale({ invoiceNo: "2026/11502", orderDate: at("2026-09-15", 20 * 60), total: 500 })];
    const plan = adoptLegacyOrders(orders, incoming);
    const ids = [...plan.adopt.map((x) => x.legacyOrderId), ...plan.supersede.map((x) => x.legacyOrderId), ...plan.ambiguous.map((x) => x.legacyOrderId), ...plan.unmatched.map((x) => x.legacyOrderId)];
    expect(ids.sort()).toEqual(orders.map((o) => o.id).sort());
    expect(plan.adopt).toHaveLength(1);
    expect(plan.supersede).toHaveLength(1);
    expect(plan.ambiguous).toHaveLength(1);
    expect(plan.unmatched).toHaveLength(1);
  });
});
