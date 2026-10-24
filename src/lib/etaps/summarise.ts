// The upload summary the manager sees and the upload log keeps (docs/PLAN.md 5.4, 5.5, 5.9).
// Counts, new usernames, unknown status words and every changed total (old and new value). Pure.

import type { AdoptionPlan } from "@/lib/etaps/adopt-legacy";
import type { BuildResult } from "@/lib/etaps/build-order";
import type { UpsertPlan } from "@/lib/etaps/plan-upsert";
import { normaliseUsername } from "@/lib/ledger/classify-order";

export type UploadSummary = {
  created: number;
  updated: number;
  unchanged: number;
  conflicts: number;
  heldInvalidPhone: number;
  heldUnknownSource: number;
  heldPhoneClash: number; // the phone's local form belongs to a different customer already
  testRows: number;
  replacements: number; // replacement orders among those created or updated
  staleStatus: number; // incoming statuses that were older than what is stored and were ignored
  newUsernames: { username: string; displayName: string; rows: number }[];
  unmappedStatusWords: { word: string; rows: number }[];
  totalChanges: { invoiceNo: string; from: number; to: number }[]; // an order whose total was edited in etaps
  adoption: { adopt: number; supersede: number; ambiguous: number; unmatched: number } | null;
};

export function summariseUpload(input: { built: readonly BuildResult[]; plan: UpsertPlan; adoption?: AdoptionPlan | null }): UploadSummary {
  const { built, plan, adoption } = input;

  const usernames = new Map<string, { displayName: string; rows: number }>();
  const words = new Map<string, number>();
  for (const result of built) {
    if (result.kind === "TEST") continue;
    if (result.newUsername) {
      const key = normaliseUsername(result.newUsername);
      const entry = usernames.get(key) ?? { displayName: result.newUsername, rows: 0 };
      entry.rows++;
      usernames.set(key, entry);
    }
    if (result.unmappedStatus !== null) words.set(result.unmappedStatus, (words.get(result.unmappedStatus) ?? 0) + 1);
  }

  const touched = new Set([...plan.create.map((r) => r.invoiceNo), ...plan.update.map((u) => u.invoiceNo)]);
  const replacements = built.filter((b) => b.kind === "ORDER" && b.record.isReplacement && touched.has(b.record.invoiceNo)).length;

  return {
    created: plan.create.length,
    updated: plan.update.length,
    unchanged: plan.unchanged.length,
    conflicts: plan.conflicts.length,
    heldInvalidPhone: built.filter((b) => b.kind === "HELD" && b.code === "INVALID_PHONE").length,
    heldUnknownSource: built.filter((b) => b.kind === "HELD" && b.code === "UNKNOWN_SOURCE").length,
    heldPhoneClash: built.filter((b) => b.kind === "HELD" && b.code === "PHONE_CLASH").length,
    testRows: built.filter((b) => b.kind === "TEST").length,
    replacements,
    staleStatus: plan.staleStatus.length,
    newUsernames: [...usernames.entries()].map(([username, v]) => ({ username, displayName: v.displayName, rows: v.rows })).sort((a, b) => a.username.localeCompare(b.username)),
    unmappedStatusWords: [...words.entries()].map(([word, rows]) => ({ word, rows })).sort((a, b) => a.word.localeCompare(b.word)),
    totalChanges: plan.update.filter((u) => u.totalChange).map((u) => ({ invoiceNo: u.invoiceNo, from: u.totalChange!.from, to: u.totalChange!.to })),
    adoption: adoption ? { adopt: adoption.adopt.length, supersede: adoption.supersede.length, ambiguous: adoption.ambiguous.length, unmatched: adoption.unmatched.length } : null,
  };
}
