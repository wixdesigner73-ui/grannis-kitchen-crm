import { describe, expect, it } from "vitest";
import { creditBatch, type CreditOrder } from "@/lib/whatsapp/credit";

const sent = new Date("2026-10-20T10:00:00Z");
const day = (n: number) => new Date(sent.getTime() + n * 86_400_000);
const o = (customerId: string, n: number, over: Partial<CreditOrder> = {}): CreditOrder => ({ customerId, orderDate: day(n), total: 1000, channel: "WHATSAPP", state: "DELIVERED", isReplacement: false, isSynthetic: false, ...over });
const items = [
  { customerId: "a", isControl: false, removed: false },
  { customerId: "b", isControl: false, removed: false },
  { customerId: "r", isControl: false, removed: true },
  { customerId: "k1", isControl: true, removed: false },
  { customerId: "k2", isControl: true, removed: false },
];
const run = (orders: CreditOrder[], creditDays = 7) => creditBatch({ items, sentAt: sent, orders, creditDays });

describe("creditBatch", () => {
  it("counts messaged customers, not removed or control", () => {
    expect(run([]).messaged).toBe(2);
    expect(run([]).control.customers).toBe(2);
  });
  it("credits an order inside the window", () => {
    const r = run([o("a", 3), o("a", 4, { total: 500 })]);
    expect(r).toMatchObject({ converted: 1, creditedOrders: 2, revenue: 1500, conversionPct: 50 });
  });
  it("the window is after sending, up to and including N days", () => {
    expect(run([o("a", 0)]).creditedOrders).toBe(0);
    expect(run([o("a", -1)]).creditedOrders).toBe(0);
    expect(run([o("a", 7)]).creditedOrders).toBe(1);
    expect(run([o("a", 7.01)]).creditedOrders).toBe(0);
  });
  it("a different window setting changes the result", () => {
    expect(run([o("a", 10)], 14).creditedOrders).toBe(1);
  });
  it("agent call sales are shown as also called, not credited", () => {
    const r = run([o("a", 2, { channel: "CALL" })]);
    expect(r).toMatchObject({ creditedOrders: 0, alsoCalledOrders: 1, converted: 0 });
  });
  it("replacements, synthetic, cancelled and returned never count", () => {
    const r = run([o("a", 1, { isReplacement: true }), o("a", 1, { isSynthetic: true }), o("a", 1, { state: "CANCELLED" }), o("a", 1, { state: "RETURNED" })]);
    expect(r.creditedOrders).toBe(0);
  });
  it("orders from removed customers are not credited", () => {
    expect(run([o("r", 2)]).creditedOrders).toBe(0);
  });
  it("measures the control group over the same window", () => {
    const r = run([o("k1", 2), o("a", 2)]);
    expect(r.control).toEqual({ customers: 2, converted: 1, conversionPct: 50 });
  });
  it("empty results have no percentage", () => {
    const r = creditBatch({ items: [], sentAt: sent, orders: [], creditDays: 7 });
    expect(r.conversionPct).toBeNull();
    expect(r.control.conversionPct).toBeNull();
  });
});
