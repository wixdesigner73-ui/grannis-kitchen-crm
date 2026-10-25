// Stop list helpers (requirements 7; docs/PLAN.md T9). Pure.
//
// An entry is ACTIVE until it is cleared. At most one active entry per customer and reason is allowed, enforced by
// a normal unique index on `activeKey`: it holds "customerId:REASON" while the entry is active and NULL once it is
// cleared (a unique index allows any number of NULLs), so clearing and re-adding later works.

import { NEW_RULES } from "@/lib/rules/defaults";
import { STOP_REASONS, STOP_REASON_LABELS, type StopReason } from "@/lib/rules/types";

export const activeKeyFor = (customerId: string, reason: StopReason) => `${customerId}:${reason}`;

export const isStopReason = (value: unknown): value is StopReason => typeof value === "string" && (STOP_REASONS as readonly string[]).includes(value);

// ---- the one-time step when the Owner turns RULES_MODE ON -----------------------------------------------------------

export type SwitchOnInput = {
  existingRuleKeys: readonly string[]; // StatusRule keys that exist now
  blacklistedCustomerIds: readonly string[]; // Customer.blacklisted = true
  activeDontCallCustomerIds: readonly string[]; // customers that already have an ACTIVE Don't-call-again entry
};

export type SwitchOnPlan = {
  rulesToInsert: { key: string; label: string; description: string; sortOrder: number }[];
  entriesToInsert: { customerId: string; reason: "DONT_CALL_AGAIN"; source: "MIGRATED"; note: string; activeKey: string }[];
  alreadyThere: number; // blacklisted customers that already have the entry
};

// Nothing is unblocked, only added; running it twice adds nothing the second time.
export function planSwitchOn(input: SwitchOnInput): SwitchOnPlan {
  const haveRule = new Set(input.existingRuleKeys);
  const haveEntry = new Set(input.activeDontCallCustomerIds);
  const entries: SwitchOnPlan["entriesToInsert"] = [];
  const seen = new Set<string>();
  for (const id of input.blacklistedCustomerIds) {
    if (seen.has(id)) continue;
    seen.add(id);
    if (!haveEntry.has(id)) entries.push({ customerId: id, reason: "DONT_CALL_AGAIN", source: "MIGRATED", note: "migrated from the old blacklist", activeKey: activeKeyFor(id, "DONT_CALL_AGAIN") });
  }
  return {
    rulesToInsert: NEW_RULES.filter((r) => !haveRule.has(r.key)),
    entriesToInsert: entries,
    alreadyThere: seen.size - entries.length,
  };
}

// ---- the download -------------------------------------------------------------------------------------------------

// A cell that starts with = + - @ (or a tab / carriage return) can run as a formula when the file is opened in Excel,
// so it is prefixed with an apostrophe.
export function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? "" : value instanceof Date ? value.toISOString() : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export type StopListRow = { name: string; phone: string; reason: StopReason; note: string | null; source: string; addedAt: Date; addedBy: string | null };

export function stopListCsv(rows: readonly StopListRow[]): string {
  const header = ["Name", "Phone", "Reason", "Note", "Source", "Added at (UTC)", "Added by"];
  const lines = [header.map(csvCell).join(",")];
  for (const r of rows) {
    lines.push([r.name, r.phone, STOP_REASON_LABELS[r.reason], r.note, r.source, r.addedAt, r.addedBy].map(csvCell).join(","));
  }
  return "﻿" + lines.join("\r\n") + "\r\n"; // the BOM makes Excel read names and Urdu text correctly
}
