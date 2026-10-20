import { describe, expect, it } from "vitest";
import {
  classifyOrder,
  normaliseUsername,
  replacementReason,
  testReason,
  type EtapsRole,
  type UsernameMap,
} from "@/lib/ledger/classify-order";

const PATTERN = "^#\\d+$";
const usernames: UsernameMap = new Map<string, EtapsRole | null>([
  ["shopify", "WEBSITE"],
  ["csr 1", "CSR"],
  ["agent 1", "CALL_AGENT"],
  ["wa 1", "WHATSAPP_OPERATOR"],
  ["admin", "OTHER"],
  ["system", "IGNORED"],
  ["new person", null],
]);
const base = { websiteInvoicePattern: PATTERN, usernames };

describe("normaliseUsername", () => {
  it("trims, collapses spaces and lower-cases", () => {
    expect(normaliseUsername("  CSR   1 ")).toBe("csr 1");
  });
  it("returns empty for non-text", () => {
    expect(normaliseUsername(null)).toBe("");
    expect(normaliseUsername(7)).toBe("");
  });
});

describe("classifyOrder: mapped usernames", () => {
  it.each([
    ["Shopify", "WEBSITE"],
    ["CSR 1", "CSR"],
    ["Agent 1", "CALL"],
    ["WA 1", "WHATSAPP"],
    ["Admin", "CSR"],
  ])("%s -> %s", (createdBy, channel) => {
    const result = classifyOrder({ ...base, invoiceNo: "2026/11444", createdBy });
    expect(result).toEqual({ channel, heldReason: null, newUsername: null });
  });

  it("matches ignoring case and spaces", () => {
    expect(classifyOrder({ ...base, invoiceNo: "x", createdBy: "  csr  1" }).channel).toBe("CSR");
  });

  it("a mapped username beats the invoice pattern", () => {
    expect(classifyOrder({ ...base, invoiceNo: "#124500", createdBy: "CSR 1" }).channel).toBe("CSR");
  });

  it("an IGNORED username is held, not guessed", () => {
    const result = classifyOrder({ ...base, invoiceNo: "#1", createdBy: "System" });
    expect(result.channel).toBe("UNKNOWN");
    expect(result.heldReason).toMatch(/ignored/);
  });
});

describe("classifyOrder: fallbacks", () => {
  it("a website-style invoice from a new username is WEBSITE, and the username is recorded", () => {
    const result = classifyOrder({ ...base, invoiceNo: "#124500", createdBy: "Somebody" });
    expect(result.channel).toBe("WEBSITE");
    expect(result.newUsername).toBe("Somebody");
  });

  it("a pending-sale match is a CALL", () => {
    const result = classifyOrder({ ...base, invoiceNo: "2026/11444", createdBy: "Somebody", pendingSaleMatch: true });
    expect(result.channel).toBe("CALL");
  });

  it("the website pattern wins over a pending-sale match", () => {
    expect(classifyOrder({ ...base, invoiceNo: "#9", createdBy: null, pendingSaleMatch: true }).channel).toBe("WEBSITE");
  });

  it("a new username with a non-website invoice is held as unknown", () => {
    const result = classifyOrder({ ...base, invoiceNo: "2026/11444", createdBy: "Somebody" });
    expect(result.channel).toBe("UNKNOWN");
    expect(result.heldReason).toBe("unknown source: Somebody is a new username");
    expect(result.newUsername).toBe("Somebody");
  });

  it("a known but unassigned username is held and not re-added", () => {
    const result = classifyOrder({ ...base, invoiceNo: "2026/11444", createdBy: "New Person" });
    expect(result.channel).toBe("UNKNOWN");
    expect(result.heldReason).toMatch(/not assigned yet/);
    expect(result.newUsername).toBeNull();
  });

  it("no Created By and a non-website invoice is held", () => {
    const result = classifyOrder({ ...base, invoiceNo: "2026/11444", createdBy: "  " });
    expect(result.channel).toBe("UNKNOWN");
    expect(result.heldReason).toBe("no Created By value");
    expect(result.newUsername).toBeNull();
  });

  it("no invoice number never matches the website pattern", () => {
    expect(classifyOrder({ ...base, invoiceNo: null, createdBy: null }).channel).toBe("UNKNOWN");
  });

  it("an invalid pattern classifies nothing and does not throw", () => {
    const result = classifyOrder({ ...base, websiteInvoicePattern: "(", invoiceNo: "#1", createdBy: null });
    expect(result.channel).toBe("UNKNOWN");
  });

  it("collapses spaces in the recorded new username", () => {
    expect(classifyOrder({ ...base, invoiceNo: "x", createdBy: " Some   body " }).newUsername).toBe("Some body");
  });
});

describe("replacementReason", () => {
  it("a total at or below the limit is a replacement", () => {
    expect(replacementReason({ total: 250, limit: 250 })).toBe("TOTAL_AT_OR_BELOW_LIMIT");
    expect(replacementReason({ total: 0, limit: 250 })).toBe("TOTAL_AT_OR_BELOW_LIMIT");
  });
  it("a total above the limit is not", () => {
    expect(replacementReason({ total: 251, limit: 250 })).toBeNull();
  });
  it("Order Type Replacement counts, ignoring case", () => {
    expect(replacementReason({ total: 3000, limit: 250, orderType: " REPLACEMENT " })).toBe("ORDER_TYPE");
  });
  it("Order Source Replacement counts", () => {
    expect(replacementReason({ total: 3000, limit: 250, orderSource: "Replacement" })).toBe("ORDER_SOURCE");
  });
  it("other sources do not", () => {
    expect(replacementReason({ total: 3000, limit: 250, orderType: "Normal", orderSource: "Shopify" })).toBeNull();
  });
  it("the limit is a parameter", () => {
    expect(replacementReason({ total: 400, limit: 500 })).toBe("TOTAL_AT_OR_BELOW_LIMIT");
  });
  it("a non-numeric total is not treated as a replacement", () => {
    expect(replacementReason({ total: Number.NaN, limit: 250 })).toBeNull();
  });
});

describe("testReason", () => {
  const testPhones = new Set(["+923222222222"]);
  it("a phone on the test list", () => {
    expect(testReason({ phoneE164: "+923222222222", customerName: "Ali", testPhones })).toBe("TEST_PHONE");
  });
  it("the word test in the name", () => {
    expect(testReason({ phoneE164: "+923001234567", customerName: "Test Customer", testPhones })).toBe("TEST_NAME");
    expect(testReason({ phoneE164: null, customerName: "order-TEST-1", testPhones })).toBe("TEST_NAME");
  });
  it("only the whole word counts", () => {
    expect(testReason({ phoneE164: null, customerName: "Attestation Khan", testPhones })).toBeNull();
    expect(testReason({ phoneE164: null, customerName: "Contest Winner", testPhones })).toBeNull();
  });
  it("a normal customer is not a test", () => {
    expect(testReason({ phoneE164: "+923001234567", customerName: "Ayesha Khan", testPhones })).toBeNull();
  });
  it("blank values are fine", () => {
    expect(testReason({ phoneE164: null, customerName: null, testPhones })).toBeNull();
  });
});
