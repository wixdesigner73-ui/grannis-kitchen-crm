// Invented rows in the shape of the real etaps files, for the tests only (no real customer data).

import type { BuildContext } from "@/lib/etaps/build-order";
import type { EtapsRow } from "@/lib/etaps/validate-rows";
import type { EtapsRole } from "@/lib/ledger/classify-order";
import { DEFAULT_STATUS_WORDS } from "@/lib/ledger/order-state";
import { instantFromKarachi } from "@/lib/time";

export const at = (key: string, minute = 600) => instantFromKarachi(key, minute);

export function etapsRow(over: Partial<EtapsRow> = {}): EtapsRow {
  return {
    rowNumber: 2,
    invoiceNo: "#124500",
    orderDate: at("2026-10-16", 14 * 60 + 35),
    phoneRaw: "+923001234567",
    phoneE164: "+923001234567",
    phoneIssue: null,
    total: 2750,
    statusRaw: "Received",
    orderSource: "Shopify",
    products: "1 x Oats With Nuts Breakfast Essential-500g-1353-1",
    productsTruncated: false,
    createdBy: "Shopify",
    orderType: "Normal",
    shippedAt: null,
    deliveredAt: null,
    statusAt: null,
    deliveryCharges: null,
    paymentMethod: "COD",
    customerName: "Fixture Customer",
    city: "Lahore",
    address: "House 1",
    cancelReason: null,
    courier: null,
    ...over,
  };
}

export function buildContext(over: Partial<BuildContext> = {}): BuildContext {
  const usernames = new Map<string, EtapsRole | null>([
    ["shopify", "WEBSITE"],
    ["csr 1", "CSR"],
    ["agent 1", "CALL_AGENT"],
    ["wa 1", "WHATSAPP_OPERATOR"],
    ["unassigned person", null],
  ]);
  return {
    statusMap: DEFAULT_STATUS_WORDS,
    usernames,
    websiteInvoicePattern: "^#\\d+$",
    replacementLimit: 250,
    testPhones: new Set(["+923222222222"]),
    ...over,
  };
}
