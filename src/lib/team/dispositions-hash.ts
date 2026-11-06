// A fingerprint of what the "Add the three new dispositions" button showed, so pressing it acts only on exactly that
// (the same idea as the other confirm buttons). Pure.

import { planFingerprint } from "@/lib/etaps/plan-hash";
import type { TeamDispositionPlan } from "@/lib/team/dispositions";

export const teamDispositionsHash = (plan: TeamDispositionPlan) => planFingerprint({ insert: plan.toInsert.map((r) => r.key), there: plan.alreadyThere });
