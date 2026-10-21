import { describe, expect, it } from "vitest";
import { buildOrder } from "@/lib/etaps/build-order";
import { at, buildContext, etapsRow } from "@/lib/etaps/fixtures";

const ctx = buildContext();
const asOrder = (r: ReturnType<typeof buildOrder>) => {
  if (r.kind !== "ORDER") throw new Error(`expected ORDER, got ${r.kind}`);
  return r;
};

describe("buildOrder: a normal order", () => {
  it("builds the record from the row", () => {
    const { record } = asOrder(buildOrder(etapsRow(), ctx));
    expect(record).toMatchObject({
      invoiceNo: "#124500",
      phoneE164: "+923001234567",
      total: 2750,
      channel: "WEBSITE",
      state: "OPEN",
      statusRaw: "Received",
      createdByUsername: "Shopify",
      isReplacement: false,
      itemsComplete: true,
    });
  });
  it("a CSR invoice with a CSR username", () => {
    const { record } = asOrder(buildOrder(etapsRow({ invoiceNo: "2026/11444", createdBy: "CSR 1", orderSource: "Whatsapp" }), ctx));
    expect(record.channel).toBe("CSR");
  });
  it("a call agent's order", () => {
    expect(asOrder(buildOrder(etapsRow({ invoiceNo: "2026/11445", createdBy: "Agent 1" }), ctx)).record.channel).toBe("CALL");
  });
  it("a WhatsApp operator's order", () => {
    expect(asOrder(buildOrder(etapsRow({ invoiceNo: "2026/11446", createdBy: "WA 1" }), ctx)).record.channel).toBe("WHATSAPP");
  });
  it("username matching ignores case: Shopify and shopify are the same user", () => {
    for (const createdBy of ["Shopify", "shopify", "SHOPIFY", " Shopify "]) {
      const r = asOrder(buildOrder(etapsRow({ createdBy }), ctx));
      expect(r.record.channel).toBe("WEBSITE");
      expect(r.newUsername).toBeNull();
    }
  });
  it("keeps the delivered and cancel details", () => {
    const { record } = asOrder(buildOrder(etapsRow({ statusRaw: "Returned", deliveredAt: at("2026-10-22"), cancelReason: "Customer refused", courier: "TCS", statusAt: at("2026-10-23") }), ctx));
    expect(record.state).toBe("RETURNED");
    expect(record.cancelReason).toBe("Customer refused");
    expect(record.courier).toBe("TCS");
    expect(record.statusUpdatedAt).toEqual(at("2026-10-23"));
  });
  it('a "-" cancel reason is no reason', () => {
    expect(asOrder(buildOrder(etapsRow({ cancelReason: "-" }), ctx)).record.cancelReason).toBeNull();
  });
  it("a cut-off product list is not complete", () => {
    expect(asOrder(buildOrder(etapsRow({ productsTruncated: true }), ctx)).record.itemsComplete).toBe(false);
    expect(asOrder(buildOrder(etapsRow({ products: null }), ctx)).record.itemsComplete).toBe(false);
  });
});

describe("buildOrder: status words", () => {
  it.each([
    ["Received", "OPEN"],
    ["On Hold", "OPEN"],
    ["Shipped", "SHIPPED"],
    ["Delivered", "DELIVERED"],
    ["Returned", "RETURNED"],
    ["Cancelled", "CANCELLED"],
  ])("%s is %s", (word, state) => {
    const r = asOrder(buildOrder(etapsRow({ statusRaw: word }), ctx));
    expect(r.record.state).toBe(state);
    expect(r.unmappedStatus).toBeNull();
  });
  it("an unknown word makes the order UNMAPPED and is reported", () => {
    const r = asOrder(buildOrder(etapsRow({ statusRaw: "Out For Delivery" }), ctx));
    expect(r.record.state).toBe("UNMAPPED");
    expect(r.record.statusRaw).toBe("Out For Delivery");
    expect(r.unmappedStatus).toBe("out for delivery");
  });
  it("a blank status is UNMAPPED and reported as empty", () => {
    const r = asOrder(buildOrder(etapsRow({ statusRaw: null }), ctx));
    expect(r.record.state).toBe("UNMAPPED");
    expect(r.unmappedStatus).toBe("(empty)");
  });
  it("a word the manager added to the map is used", () => {
    const r = asOrder(buildOrder(etapsRow({ statusRaw: "Dispatched" }), buildContext({ statusMap: { dispatched: "SHIPPED" } })));
    expect(r.record.state).toBe("SHIPPED");
  });
});

describe("buildOrder: replacements", () => {
  it("a total of 250 is a replacement, 251 is not", () => {
    expect(asOrder(buildOrder(etapsRow({ total: 250 }), ctx)).record.isReplacement).toBe(true);
    expect(asOrder(buildOrder(etapsRow({ total: 251 }), ctx)).record.isReplacement).toBe(false);
  });
  it("Order Type Replacement counts at any total", () => {
    const { record } = asOrder(buildOrder(etapsRow({ total: 4000, orderType: "Replacement" }), ctx));
    expect(record.isReplacement).toBe(true);
    expect(record.replacementReason).toBe("ORDER_TYPE");
  });
  it("the limit is a setting", () => {
    expect(asOrder(buildOrder(etapsRow({ total: 400 }), buildContext({ replacementLimit: 500 }))).record.isReplacement).toBe(true);
  });
});

describe("buildOrder: held rows", () => {
  it("an invalid phone is held, with the reason", () => {
    const r = buildOrder(etapsRow({ phoneE164: null, phoneIssue: "NOT_MOBILE", phoneRaw: "042-35761234" }), ctx);
    expect(r).toMatchObject({ kind: "HELD", code: "INVALID_PHONE" });
    if (r.kind === "HELD") expect(r.reason).toContain("landline");
  });
  it("an unknown username on a non-website invoice is held as unknown source", () => {
    const r = buildOrder(etapsRow({ invoiceNo: "2026/11444", createdBy: "New Person" }), ctx);
    expect(r).toMatchObject({ kind: "HELD", code: "UNKNOWN_SOURCE", newUsername: "New Person" });
  });
  it("a known but unassigned username is held and not reported as new", () => {
    const r = buildOrder(etapsRow({ invoiceNo: "2026/11444", createdBy: "Unassigned Person" }), ctx);
    expect(r).toMatchObject({ kind: "HELD", code: "UNKNOWN_SOURCE", newUsername: null });
  });
  it("a missing Created By on a non-website invoice is held", () => {
    expect(buildOrder(etapsRow({ invoiceNo: "2026/11444", createdBy: null }), ctx)).toMatchObject({ kind: "HELD", code: "UNKNOWN_SOURCE" });
  });
  it("a website invoice with a new username is an order, and the username is reported", () => {
    const r = asOrder(buildOrder(etapsRow({ createdBy: "Somebody New" }), ctx));
    expect(r.record.channel).toBe("WEBSITE");
    expect(r.newUsername).toBe("Somebody New");
  });
  it("a held row still reports its new username and unknown status word", () => {
    const r = buildOrder(etapsRow({ phoneE164: null, phoneIssue: "EMPTY", createdBy: "Somebody New", statusRaw: "Weird" }), ctx);
    expect(r).toMatchObject({ kind: "HELD", newUsername: "Somebody New", unmappedStatus: "weird" });
  });
  it("a pending-sale match makes a non-website order a call order", () => {
    const r = buildOrder(etapsRow({ invoiceNo: "2026/11444", createdBy: "New Person" }), buildContext({ pendingSaleMatch: () => true }));
    expect(asOrder(r).record.channel).toBe("CALL");
  });
});

describe("buildOrder: test orders create no order", () => {
  it("the reference test phone", () => {
    const r = buildOrder(etapsRow({ phoneE164: "+923222222222" }), ctx);
    expect(r).toMatchObject({ kind: "TEST", reason: "TEST_PHONE", invoiceNo: "#124500" });
  });
  it.each([["Test Customer"], ["test"], ["TEST"], ["Ali test order"], ["order-TEST-1"], ["Test, Ali"]])('the whole word in "%s"', (customerName) => {
    expect(buildOrder(etapsRow({ customerName }), ctx)).toMatchObject({ kind: "TEST", reason: "TEST_NAME" });
  });
  it.each([["Attestation Khan"], ["Contest Winner"], ["Latest Order"], ["Testimonial"], ["Fastest Shipper"]])('never a substring: "%s"', (customerName) => {
    expect(buildOrder(etapsRow({ customerName }), ctx).kind).toBe("ORDER");
  });
  it("a test row with an invalid phone is still a test row", () => {
    expect(buildOrder(etapsRow({ phoneE164: null, phoneIssue: "EMPTY", customerName: "Test" }), ctx).kind).toBe("TEST");
  });
  it("a test row never reports a new username", () => {
    const r = buildOrder(etapsRow({ customerName: "Test", createdBy: "Somebody New" }), ctx);
    expect(r).not.toHaveProperty("newUsername");
  });
});
