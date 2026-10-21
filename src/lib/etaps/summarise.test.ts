import { describe, expect, it } from "vitest";
import { buildOrder } from "@/lib/etaps/build-order";
import { at, buildContext, etapsRow } from "@/lib/etaps/fixtures";
import { planUpsert, type ExistingOrder } from "@/lib/etaps/plan-upsert";
import { summariseUpload } from "@/lib/etaps/summarise";

const ctx = buildContext();
const build = (rows: ReturnType<typeof etapsRow>[]) => rows.map((r) => buildOrder(r, ctx));
const plannedFor = (built: ReturnType<typeof build>, existing: ExistingOrder[] = []) =>
  planUpsert(existing, built.flatMap((b) => (b.kind === "ORDER" ? [b.record] : [])), { kind: "DAILY" });

describe("summariseUpload", () => {
  const rows = [
    etapsRow({ invoiceNo: "#1" }),
    etapsRow({ invoiceNo: "#2", total: 200 }), // replacement
    etapsRow({ invoiceNo: "#3", customerName: "Test Customer" }), // test
    etapsRow({ invoiceNo: "#4", phoneE164: null, phoneIssue: "EMPTY" }), // held: phone
    etapsRow({ invoiceNo: "2026/1", createdBy: "New Person" }), // held: source
    etapsRow({ invoiceNo: "2026/2", createdBy: "new  person" }), // held: source, same username
    etapsRow({ invoiceNo: "#5", statusRaw: "Out For Delivery" }), // unmapped word
    etapsRow({ invoiceNo: "#6", createdBy: "SHOPIFY" }), // known user, other spelling
  ];
  const built = build(rows);
  const summary = summariseUpload({ built, plan: plannedFor(built) });

  it("counts the outcomes", () => {
    expect(summary.created).toBe(4); // #1 #2 #5 #6
    expect(summary.updated).toBe(0);
    expect(summary.unchanged).toBe(0);
    expect(summary.testRows).toBe(1);
    expect(summary.heldInvalidPhone).toBe(1);
    expect(summary.heldUnknownSource).toBe(2);
    expect(summary.replacements).toBe(1);
  });
  it("lists a new username once, whatever its spelling", () => {
    expect(summary.newUsernames).toEqual([{ username: "new person", displayName: "New Person", rows: 2 }]);
  });
  it("does not report Shopify as new in any spelling", () => {
    expect(summary.newUsernames.map((u) => u.username)).not.toContain("shopify");
  });
  it("lists unknown status words with their row counts", () => {
    expect(summary.unmappedStatusWords).toEqual([{ word: "out for delivery", rows: 1 }]);
  });
  it("has no adoption section unless one was made", () => {
    expect(summary.adoption).toBeNull();
  });
});

describe("summariseUpload: changed totals and ignored statuses", () => {
  const stored: ExistingOrder = {
    id: "o1", invoiceNo: "#1", customerPhoneE164: "+923001234567", total: 2750, orderDate: at("2026-10-16", 14 * 60 + 35), channel: "WEBSITE",
    createdByUsername: "Shopify", orderSourceRaw: "Shopify", statusRaw: "Delivered", state: "DELIVERED", statusUpdatedAt: at("2026-10-22"), lastUploadKind: "WEEKLY",
    shippedAt: null, deliveredAt: null, cancelReason: null, deliveryCharges: null, paymentMethod: "COD", courier: null,
    productsText: "1 x Oats With Nuts Breakfast Essential-500g-1353-1", itemsComplete: true, isReplacement: false,
  };
  it("keeps the old and new total of an edited order", () => {
    const built = build([etapsRow({ invoiceNo: "#1", total: 3100, statusRaw: "Delivered", statusAt: at("2026-10-22") })]);
    const summary = summariseUpload({ built, plan: planUpsert([stored], built.flatMap((b) => (b.kind === "ORDER" ? [b.record] : [])), { kind: "WEEKLY" }) });
    expect(summary.updated).toBe(1);
    expect(summary.totalChanges).toEqual([{ invoiceNo: "#1", from: 2750, to: 3100 }]);
  });
  it("counts an old status that was ignored", () => {
    const built = build([etapsRow({ invoiceNo: "#1", statusRaw: "Received" })]);
    const summary = summariseUpload({ built, plan: planUpsert([stored], built.flatMap((b) => (b.kind === "ORDER" ? [b.record] : [])), { kind: "DAILY" }) });
    expect(summary.staleStatus).toBe(1);
    expect(summary.totalChanges).toEqual([]);
  });
  it("includes the adoption counts when given", () => {
    const built = build([etapsRow()]);
    const summary = summariseUpload({ built, plan: plannedFor(built), adoption: { adopt: [{ legacyOrderId: "a", invoiceNo: "#1" }], supersede: [], ambiguous: [], unmatched: [{ legacyOrderId: "b", kind: "IMPORTED", nearMisses: [] }] } });
    expect(summary.adoption).toEqual({ adopt: 1, supersede: 0, ambiguous: 0, unmatched: 1 });
  });
});
