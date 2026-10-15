import type { StatusRuleModel } from "@/generated/prisma/models";

// Spec §3/§13: next contact date is purely a function of the selected
// status's configured recontactDays — never hard-coded per call site.
export function computeNextContactDate(rule: Pick<StatusRuleModel, "recontactDays">, from: Date): Date | null {
  if (rule.recontactDays === null) return null;
  return new Date(from.getTime() + rule.recontactDays * 86_400_000);
}
