// T-ASSIGN: may this customer be given to this agent? Pure. The database side gathers the facts (src/lib/assign/db.ts).
//
// Owner decision (25 Nov 2026):
//   - the Stop list (any active entry, Do Not Call Again included, and the old blacklist), an unusable phone and a number that is not
//     in the CRM are NEVER assigned, by anybody;
//   - any other reason (recently ordered, paused, called recently, order in progress, not calling-eligible ...) refuses the number,
//     but the OWNER may override it with a written reason; the Manager never overrides;
//   - "already assigned to someone else" is only a warning: it is moved only when the person explicitly chooses "move to this agent";
//   - a number that is already open with the chosen agent is left as it is.
// Assigning never changes the customer's owner.

export type RefusalReason = { code: string; label: string };

export type AssignFacts = {
  found: boolean;
  phoneUsable: boolean;
  stopped: boolean; // an active Stop list entry or the old blacklist
  reasons: RefusalReason[]; // other reasons that block calling (overridable by the Owner)
  openWith: { agentId: string; agentName: string } | null; // a PENDING assignment on any day
  targetAgentId: string;
};

export type VerdictKind = "UNKNOWN" | "UNUSABLE_PHONE" | "STOPPED" | "REFUSED" | "ALREADY_WITH_AGENT" | "ELSEWHERE" | "READY";

export type Verdict = {
  kind: VerdictKind;
  reasons: RefusalReason[]; // why refused (REFUSED), also kept when the number is elsewhere too
  elsewhere: { agentId: string; agentName: string } | null;
};

export function verdictFor(f: AssignFacts): Verdict {
  const elsewhere = f.openWith && f.openWith.agentId !== f.targetAgentId ? f.openWith : null;
  if (!f.found) return { kind: "UNKNOWN", reasons: [], elsewhere: null };
  if (!f.phoneUsable) return { kind: "UNUSABLE_PHONE", reasons: [], elsewhere };
  if (f.stopped) return { kind: "STOPPED", reasons: f.reasons, elsewhere };
  if (f.reasons.length > 0) return { kind: "REFUSED", reasons: f.reasons, elsewhere };
  if (f.openWith && f.openWith.agentId === f.targetAgentId) return { kind: "ALREADY_WITH_AGENT", reasons: [], elsewhere: null };
  if (elsewhere) return { kind: "ELSEWHERE", reasons: [], elsewhere };
  return { kind: "READY", reasons: [], elsewhere: null };
}

export type ApplyChoice = { canOverride: boolean; overrideReason: string | null; moveElsewhere: boolean };
export type ApplyDecision =
  | { action: "ASSIGN"; override: boolean }
  | { action: "MOVE"; override: boolean }
  | { action: "SKIP"; why: "NEVER" | "NEEDS_OVERRIDE" | "NEEDS_MOVE_CHOICE" | "NOTHING_TO_DO" | "OVERRIDE_REASON_MISSING" };

export const MIN_OVERRIDE_REASON = 10;

export function decide(v: Verdict, c: ApplyChoice): ApplyDecision {
  if (v.kind === "UNKNOWN" || v.kind === "UNUSABLE_PHONE" || v.kind === "STOPPED") return { action: "SKIP", why: "NEVER" };
  if (v.kind === "ALREADY_WITH_AGENT") return { action: "SKIP", why: "NOTHING_TO_DO" };
  let override = false;
  if (v.kind === "REFUSED") {
    if (!c.canOverride) return { action: "SKIP", why: "NEEDS_OVERRIDE" };
    if ((c.overrideReason ?? "").trim().length < MIN_OVERRIDE_REASON) return { action: "SKIP", why: "OVERRIDE_REASON_MISSING" };
    override = true;
  }
  if (v.elsewhere) return c.moveElsewhere ? { action: "MOVE", override } : { action: "SKIP", why: "NEEDS_MOVE_CHOICE" };
  return { action: "ASSIGN", override };
}

export type PreviewCounts = Record<VerdictKind, number>;
export function countVerdicts(verdicts: readonly Verdict[]): PreviewCounts {
  const out: PreviewCounts = { UNKNOWN: 0, UNUSABLE_PHONE: 0, STOPPED: 0, REFUSED: 0, ALREADY_WITH_AGENT: 0, ELSEWHERE: 0, READY: 0 };
  for (const v of verdicts) out[v.kind]++;
  return out;
}

export const VERDICT_LABELS: Record<VerdictKind, string> = {
  UNKNOWN: "Not in the CRM",
  UNUSABLE_PHONE: "Not a usable phone number",
  STOPPED: "On the Stop list / Do Not Call Again",
  REFUSED: "Not allowed right now",
  ALREADY_WITH_AGENT: "Already with this agent",
  ELSEWHERE: "Already assigned to another agent",
  READY: "Ready to assign",
};
