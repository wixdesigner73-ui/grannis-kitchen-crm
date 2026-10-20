// Classification of an etaps order row (docs/PLAN.md section 5.5 to 5.7, requirements 4).
// Pure functions: the channel (website / call / CSR / WhatsApp / unknown), the replacement
// rule and the test-order rule. No database; the username table is passed in.

export type Channel = "WEBSITE" | "CALL" | "CSR" | "WHATSAPP" | "UNKNOWN";

// What the manager says an etaps username is (the "Created By" mapping table).
export type EtapsRole = "WEBSITE" | "CALL_AGENT" | "CSR" | "WHATSAPP_OPERATOR" | "OTHER" | "IGNORED";

// Usernames are matched ignoring case and extra spaces: "csr  1" is "CSR 1".
export function normaliseUsername(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw.trim().replace(/\s+/g, " ").toLowerCase();
}

// normalised username -> role; a username present with `null` is known but not yet assigned.
export type UsernameMap = ReadonlyMap<string, EtapsRole | null>;

export type ClassifyInput = {
  invoiceNo: string | null;
  createdBy: string | null;
  usernames: UsernameMap;
  websiteInvoicePattern: string; // the WEBSITE_INVOICE_PATTERN setting
  pendingSaleMatch?: boolean; // the order matches an agent's pending sale (docs/PLAN.md section 6)
};

export type ClassifyResult = {
  channel: Channel;
  heldReason: string | null; // why the order is held as "unknown source"
  newUsername: string | null; // a username not in the table yet: add it as unassigned for the manager
};

const ROLE_TO_CHANNEL: Record<Exclude<EtapsRole, "IGNORED">, Channel> = {
  WEBSITE: "WEBSITE",
  CALL_AGENT: "CALL",
  CSR: "CSR",
  WHATSAPP_OPERATOR: "WHATSAPP",
  OTHER: "CSR",
};

function matchesWebsitePattern(invoiceNo: string | null, pattern: string): boolean {
  if (!invoiceNo) return false;
  try {
    return new RegExp(pattern).test(invoiceNo.trim());
  } catch {
    return false; // an invalid pattern never classifies anything
  }
}

// The channel of an order. A username the manager has mapped decides first. Otherwise
// (blank, brand-new or not yet assigned) a website-style invoice means a website order,
// a match with a pending sale means a call, and anything else is held as "unknown source"
// until the manager maps the username; it is never guessed.
export function classifyOrder(input: ClassifyInput): ClassifyResult {
  const username = normaliseUsername(input.createdBy);
  const known = username !== "" && input.usernames.has(username);
  const role = known ? input.usernames.get(username) ?? null : null;
  const newUsername = username !== "" && !known ? (input.createdBy as string).trim().replace(/\s+/g, " ") : null;

  if (role === "IGNORED") return { channel: "UNKNOWN", heldReason: "username is set to ignored", newUsername };
  if (role) return { channel: ROLE_TO_CHANNEL[role], heldReason: null, newUsername };

  if (matchesWebsitePattern(input.invoiceNo, input.websiteInvoicePattern)) return { channel: "WEBSITE", heldReason: null, newUsername };
  if (input.pendingSaleMatch) return { channel: "CALL", heldReason: null, newUsername };

  const heldReason = username === "" ? "no Created By value" : known ? `unknown source: ${input.createdBy!.trim()} is not assigned yet` : `unknown source: ${input.createdBy!.trim()} is a new username`;
  return { channel: "UNKNOWN", heldReason, newUsername };
}

// ---- replacement orders -------------------------------------------------------------------------------

export type ReplacementReason = "TOTAL_AT_OR_BELOW_LIMIT" | "ORDER_TYPE" | "ORDER_SOURCE";

// A replacement is not a sale, not a reorder and earns no commission. Rule (requirements 4):
// a total at or below the limit (setting, 250). The real reports also say so explicitly
// (Order Type or Order Source "Replacement"), so either signal counts.
export function replacementReason(input: {
  total: number;
  limit: number;
  orderType?: string | null;
  orderSource?: string | null;
}): ReplacementReason | null {
  if (Number.isFinite(input.total) && input.total <= input.limit) return "TOTAL_AT_OR_BELOW_LIMIT";
  if ((input.orderType ?? "").trim().toLowerCase() === "replacement") return "ORDER_TYPE";
  if ((input.orderSource ?? "").trim().toLowerCase() === "replacement") return "ORDER_SOURCE";
  return null;
}

// ---- test orders ---------------------------------------------------------------------------------------------

export type TestReason = "TEST_PHONE" | "TEST_NAME";

// Test orders are ignored everywhere (requirements 4): a phone on the manager's test list,
// or a customer name that contains the word "test".
export function testReason(input: { phoneE164: string | null; customerName: string | null; testPhones: ReadonlySet<string> }): TestReason | null {
  if (input.phoneE164 && input.testPhones.has(input.phoneE164)) return "TEST_PHONE";
  if (input.customerName && /(^|[^\p{L}\p{N}])test([^\p{L}\p{N}]|$)/iu.test(input.customerName)) return "TEST_NAME";
  return null;
}
