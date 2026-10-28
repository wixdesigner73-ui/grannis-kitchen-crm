// The stopgap until customer ownership (T12): the Manager uploads an agent's regular-customer phone list and those customers
// are not messaged on WhatsApp. This file reads the list and works out what an upload would do (the preview) without
// writing anything. Pure.

import { PHONE_ISSUE_LABELS, normalizePhone } from "@/lib/phone";

export const exclusionKey = (customerId: string) => `${customerId}:EXCLUDE`;

const HEADER_NAMES = new Set(["phone", "phonenumber", "contact", "contactnumber", "mobile", "mobilenumber", "cell", "cellnumber", "number", "mobileno", "phoneno"]);
const norm = (h: unknown) => (typeof h === "string" ? h.toLowerCase().replace(/[^a-z0-9]/g, "") : "");

export type PhoneColumn = { ok: true; values: unknown[] } | { ok: false; error: string };

// Finds the phone column by its header; a list with no header at all (just numbers) also works.
export function extractPhones(headers: readonly unknown[], rows: readonly (readonly unknown[])[]): PhoneColumn {
  const byName = headers.findIndex((h) => HEADER_NAMES.has(norm(h)));
  if (byName >= 0) return { ok: true, values: rows.map((r) => r[byName]) };
  const first = headers[0];
  if (first !== undefined && first !== null && normalizePhone(first).status === "VALID") {
    return { ok: true, values: [first, ...rows.map((r) => r[0])] }; // the first row is already a number: there was no header
  }
  return { ok: false, error: "The file needs a column called Phone (or Contact Number, Mobile ...), or just a list of phone numbers." };
}

export type ExclusionPlan = {
  total: number; // non-blank rows
  matched: { customerId: string; phoneE164: string }[]; // new exclusions
  already: number; // matched customers that are already excluded
  unmatched: string[]; // valid numbers that are not a customer (E.164)
  invalid: { raw: string; issue: string }[];
  duplicatesInFile: number;
};

export function planExclusions(values: readonly unknown[], customerIdByE164: ReadonlyMap<string, string>, alreadyExcluded: ReadonlySet<string>): ExclusionPlan {
  const plan: ExclusionPlan = { total: 0, matched: [], already: 0, unmatched: [], invalid: [], duplicatesInFile: 0 };
  const seen = new Set<string>();
  for (const raw of values) {
    if (raw === null || raw === undefined || (typeof raw === "string" && raw.trim() === "")) continue;
    plan.total++;
    const phone = normalizePhone(raw);
    if (phone.status !== "VALID") {
      plan.invalid.push({ raw: String(raw).slice(0, 40), issue: PHONE_ISSUE_LABELS[phone.issue] });
      continue;
    }
    if (seen.has(phone.e164)) {
      plan.duplicatesInFile++;
      continue;
    }
    seen.add(phone.e164);
    const customerId = customerIdByE164.get(phone.e164);
    if (!customerId) plan.unmatched.push(phone.e164);
    else if (alreadyExcluded.has(customerId)) plan.already++;
    else plan.matched.push({ customerId, phoneE164: phone.e164 });
  }
  return plan;
}
