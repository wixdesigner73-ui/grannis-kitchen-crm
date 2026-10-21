import { describe, expect, it } from "vitest";
import { buildOrder, type OrderRecord } from "@/lib/etaps/build-order";
import { at, buildContext, etapsRow } from "@/lib/etaps/fixtures";
import { planUpsert, shouldApplyStatus, type ExistingOrder } from "@/lib/etaps/plan-upsert";

const record = (over: Parameters<typeof etapsRow>[0] = {}): OrderRecord => {
  const r = buildOrder(etapsRow(over), buildContext());
  if (r.kind !== "ORDER") throw new Error("fixture must be an order");
  return r.record;
};

// An order as stored after the daily file created it.
const stored = (over: Partial<ExistingOrder> = {}): ExistingOrder => ({
  id: "ord1",
  invoiceNo: "#124500",
  customerPhoneE164: "+923001234567",
  total: 2750,
  orderDate: at("2026-10-16", 14 * 60 + 35),
  channel: "WEBSITE",
  createdByUsername: "Shopify",
  orderSourceRaw: "Shopify",
  statusRaw: "Received",
  state: "OPEN",
  statusUpdatedAt: null,
  lastUploadKind: "DAILY",
  shippedAt: null,
  deliveredAt: null,
  cancelReason: null,
  deliveryCharges: null,
  paymentMethod: "COD",
  courier: null,
  productsText: "1 x Oats With Nuts Breakfast Essential-500g-1353-1",
  itemsComplete: true,
  isReplacement: false,
  ...over,
});

describe("planUpsert: create, unchanged, update", () => {
  it("a new invoice is created", () => {
    const plan = planUpsert([], [record()], { kind: "DAILY" });
    expect(plan.create).toHaveLength(1);
    expect(plan.update).toEqual([]);
  });
  it("the same file again changes nothing (idempotent)", () => {
    const plan = planUpsert([stored()], [record()], { kind: "DAILY" });
    expect(plan.unchanged).toEqual(["#124500"]);
    expect(plan.create).toEqual([]);
    expect(plan.update).toEqual([]);
  });
  it("matches by invoice only", () => {
    const plan = planUpsert([stored()], [record({ invoiceNo: "#124501" })], { kind: "DAILY" });
    expect(plan.create).toHaveLength(1);
  });
  it("fills in details a later file brings", () => {
    const plan = planUpsert([stored()], [record({ shippedAt: at("2026-10-16", 17 * 60 + 30), courier: "TCS" })], { kind: "WEEKLY" });
    expect(plan.update).toHaveLength(1);
    expect(Object.keys(plan.update[0].changes).sort()).toEqual(["courier", "shippedAt"]);
  });
  it("a blank never overwrites a stored value", () => {
    const plan = planUpsert([stored({ courier: "TCS", paymentMethod: "COD" })], [record({ courier: null, paymentMethod: null })], { kind: "WEEKLY" });
    expect(plan.unchanged).toEqual(["#124500"]);
  });
});

describe("planUpsert: status never goes backwards", () => {
  it("Shipped moves Received forward", () => {
    const plan = planUpsert([stored()], [record({ statusRaw: "Shipped" })], { kind: "DAILY" });
    expect(plan.update[0].statusApplied).toBe(true);
    expect(plan.update[0].changes.state).toEqual({ from: "OPEN", to: "SHIPPED" });
  });
  it("an old daily file cannot undo Delivered", () => {
    const delivered = stored({ state: "DELIVERED", statusRaw: "Delivered", statusUpdatedAt: at("2026-10-22", 12 * 60 + 10), lastUploadKind: "WEEKLY" });
    const plan = planUpsert([delivered], [record({ statusRaw: "Received" })], { kind: "DAILY" });
    expect(plan.update).toEqual([]);
    expect(plan.staleStatus).toEqual(["#124500"]);
    expect(plan.unchanged).toEqual(["#124500"]); // nothing is written, and the manager can see it was ignored
  });
  it("an old daily file cannot undo Shipped either", () => {
    const shipped = stored({ state: "SHIPPED", statusRaw: "Shipped" });
    const plan = planUpsert([shipped], [record({ statusRaw: "Received" })], { kind: "DAILY" });
    expect(plan.update).toEqual([]);
    expect(plan.staleStatus).toEqual(["#124500"]);
  });
  it("Delivered to Returned is applied when the file's Status Updated At is newer", () => {
    const delivered = stored({ state: "DELIVERED", statusRaw: "Delivered", statusUpdatedAt: at("2026-10-22", 12 * 60 + 10), lastUploadKind: "WEEKLY" });
    const plan = planUpsert([delivered], [record({ statusRaw: "Returned", statusAt: at("2026-10-27", 9 * 60) })], { kind: "WEEKLY" });
    expect(plan.update).toHaveLength(1);
    expect(plan.update[0].statusApplied).toBe(true);
    expect(plan.update[0].changes.state).toEqual({ from: "DELIVERED", to: "RETURNED" });
    expect(plan.update[0].changes.statusUpdatedAt.to).toEqual(at("2026-10-27", 9 * 60));
  });
  it("Delivered to Returned is NOT applied when the file's Status Updated At is older", () => {
    const delivered = stored({ state: "DELIVERED", statusRaw: "Delivered", statusUpdatedAt: at("2026-10-27", 9 * 60), lastUploadKind: "WEEKLY" });
    const plan = planUpsert([delivered], [record({ statusRaw: "Returned", statusAt: at("2026-10-22", 12 * 60) })], { kind: "WEEKLY" });
    expect(plan.update).toEqual([]);
    expect(plan.staleStatus).toEqual(["#124500"]);
  });
  it("two final statuses without a time are never swapped", () => {
    const delivered = stored({ state: "DELIVERED", statusRaw: "Delivered" });
    expect(shouldApplyStatus(delivered, record({ statusRaw: "Returned" }), "DAILY")).toBe(false);
  });
  it("a weekly file arriving before the daily one still gives the right result", () => {
    const afterWeekly = stored({ state: "DELIVERED", statusRaw: "Delivered", statusUpdatedAt: at("2026-10-22", 12 * 60 + 10), lastUploadKind: "WEEKLY" });
    const plan = planUpsert([afterWeekly], [record({ statusRaw: "Received" })], { kind: "DAILY" });
    expect(plan.update).toEqual([]);
  });
  it("the same time: the weekly report beats the daily one", () => {
    const t = at("2026-10-22", 12 * 60);
    const fromDaily = stored({ state: "SHIPPED", statusRaw: "Shipped", statusUpdatedAt: t, lastUploadKind: "DAILY" });
    expect(shouldApplyStatus(fromDaily, record({ statusRaw: "Delivered", statusAt: t }), "WEEKLY")).toBe(true);
    const fromWeekly = stored({ state: "DELIVERED", statusRaw: "Delivered", statusUpdatedAt: t, lastUploadKind: "WEEKLY" });
    expect(shouldApplyStatus(fromWeekly, record({ statusRaw: "Shipped", statusAt: t }), "DAILY")).toBe(false);
  });
  it("an UNMAPPED stored status is replaced by a mapped one", () => {
    const unknown = stored({ state: "UNMAPPED", statusRaw: "Weird" });
    expect(shouldApplyStatus(unknown, record({ statusRaw: "Received" }), "DAILY")).toBe(true);
  });
  it("an incoming UNMAPPED word never replaces a stored status without a newer time", () => {
    expect(shouldApplyStatus(stored(), record({ statusRaw: "Weird" }), "DAILY")).toBe(false);
  });
  it("a dated status wins over a stored status that has no time", () => {
    expect(shouldApplyStatus(stored(), record({ statusRaw: "Cancelled", statusAt: at("2026-10-17") }), "WEEKLY")).toBe(true);
  });
  it("same state and word: nothing to apply", () => {
    expect(shouldApplyStatus(stored(), record({ statusRaw: "Received" }), "DAILY")).toBe(false);
  });
});

describe("planUpsert: a changed total", () => {
  it("updates the stored total and keeps the old and new value", () => {
    const plan = planUpsert([stored()], [record({ total: 3100 })], { kind: "WEEKLY" });
    expect(plan.update).toHaveLength(1);
    expect(plan.update[0].totalChange).toEqual({ from: 2750, to: 3100 });
    expect(plan.update[0].changes.total).toEqual({ from: 2750, to: 3100 });
  });
  it("no total change is reported when the total is the same", () => {
    const plan = planUpsert([stored()], [record({ shippedAt: at("2026-10-17") })], { kind: "WEEKLY" });
    expect(plan.update[0].totalChange).toBeNull();
  });
});

describe("planUpsert: conflicts", () => {
  it("the same invoice for a different phone is a conflict and is not applied", () => {
    const plan = planUpsert([stored()], [record({ phoneE164: "+923009998888", total: 9999 })], { kind: "DAILY" });
    expect(plan.conflicts).toHaveLength(1);
    expect(plan.conflicts[0].code).toBe("PHONE_MISMATCH");
    expect(plan.update).toEqual([]);
    expect(plan.create).toEqual([]);
  });
  it("a stored order with no known phone is not a conflict", () => {
    const plan = planUpsert([stored({ customerPhoneE164: null })], [record()], { kind: "DAILY" });
    expect(plan.conflicts).toEqual([]);
  });
});

describe("planUpsert: a whole file", () => {
  it("splits a mixed file correctly", () => {
    const existing = [stored(), stored({ id: "ord2", invoiceNo: "#124501", state: "DELIVERED", statusRaw: "Delivered", statusUpdatedAt: at("2026-10-20"), lastUploadKind: "WEEKLY" })];
    const incoming = [record(), record({ invoiceNo: "#124501", statusRaw: "Received" }), record({ invoiceNo: "#124502" }), record({ invoiceNo: "2026/11444", createdBy: "CSR 1", total: 1800 })];
    const plan = planUpsert(existing, incoming, { kind: "DAILY" });
    expect(plan.unchanged).toEqual(["#124500", "#124501"]);
    expect(plan.staleStatus).toEqual(["#124501"]);
    expect(plan.create.map((r) => r.invoiceNo)).toEqual(["#124502", "2026/11444"]);
  });
  it("handles 5,000 orders quickly", () => {
    const incoming = Array.from({ length: 5000 }, (_, i) => record({ invoiceNo: `2026/${20000 + i}`, createdBy: "CSR 1" }));
    const existing = incoming.slice(0, 2500).map((r, i) => stored({ id: `o${i}`, invoiceNo: r.invoiceNo, channel: "CSR", createdByUsername: "CSR 1" }));
    const start = Date.now();
    const plan = planUpsert(existing, incoming, { kind: "DAILY" });
    expect(plan.create).toHaveLength(2500);
    expect(Date.now() - start).toBeLessThan(3000);
  });
});
