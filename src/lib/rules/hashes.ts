// Fingerprints of what the Disposition rules screen showed, so a confirm button only acts on exactly that
// (the same idea as the upload's planHash). Pure.

import { planFingerprint } from "@/lib/etaps/plan-hash";
import { hasChanges, type RuleChange } from "@/lib/rules/defaults";
import type { SwitchOnPlan } from "@/lib/rules/stop-list";

export const defaultsHash = (preview: readonly RuleChange[]) => planFingerprint(preview.filter(hasChanges));

export const switchHash = (plan: Pick<SwitchOnPlan, "rulesToInsert" | "entriesToInsert">) =>
  planFingerprint({ rules: plan.rulesToInsert.map((r) => r.key), entries: plan.entriesToInsert.map((e) => e.customerId) });
