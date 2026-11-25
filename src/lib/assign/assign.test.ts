import { describe, expect, it } from "vitest";
import { parsePhoneList } from "@/lib/assign/phone-list";
import { countVerdicts, decide, verdictFor, type AssignFacts } from "@/lib/assign/verdict";
import { assignmentBanner, explainEmptyQueue, howAssigned, isWorkingDay, remainingFor, statusLabel } from "@/lib/assign/labels";

describe("pasted phone lists", () => {
  it("accepts any spelling, one per line, and counts repeats once", () => {
    const r = parsePhoneList("0300-1234567\n+92 300 1234567\n923001234567\n0301 7654321\r\n\n");
    expect(r.phones.map((p) => p.e164)).toEqual(["+923001234567", "+923017654321"]);
    expect(r.duplicates).toBe(2);
    expect(r.unusable).toEqual([]);
  });
  it("reads the first usable cell of a csv line and ignores a header", () => {
    const r = parsePhoneList("Name,Phone\nAyesha,0300-1234567\n0301 7654321;Bilal\nzzz");
    expect(r.phones.map((p) => p.e164)).toEqual(["+923001234567", "+923017654321"]);
    expect(r.linesRead).toBe(2);
  });
  it("reports a number that cannot be used without echoing the whole line", () => {
    const r = parsePhoneList("12345\n0300-1234567");
    expect(r.unusable).toEqual([{ line: 1, preview: "12345" }]);
    expect(parsePhoneList("123456789012345678").unusable[0].preview).toBe("123456…");
  });
});

const facts = (o: Partial<AssignFacts> = {}): AssignFacts => ({ found: true, phoneUsable: true, stopped: false, reasons: [], openWith: null, targetAgentId: "a1", ...o });
const choice = (o: Partial<Parameters<typeof decide>[1]> = {}) => ({ canOverride: false, overrideReason: null, moveElsewhere: false, ...o });
const recent = { code: "RECENT_ORDER", label: "Ordered 3 days ago" };

describe("who may be assigned (owner decision 25 Nov)", () => {
  it("a clean number is ready; the verdicts are counted", () => {
    const v = verdictFor(facts());
    expect(v.kind).toBe("READY");
    expect(decide(v, choice())).toEqual({ action: "ASSIGN", override: false });
    expect(countVerdicts([v, verdictFor(facts({ found: false }))]).READY).toBe(1);
  });
  it("not in the CRM, an unusable phone and the Stop list are never assigned, even by the Owner", () => {
    for (const f of [facts({ found: false }), facts({ phoneUsable: false }), facts({ stopped: true }), facts({ stopped: true, reasons: [recent] })]) {
      expect(decide(verdictFor(f), choice({ canOverride: true, overrideReason: "the owner is sure about this", moveElsewhere: true }))).toEqual({ action: "SKIP", why: "NEVER" });
    }
  });
  it("any other reason refuses; only the Owner may override, with a written reason", () => {
    const v = verdictFor(facts({ reasons: [recent] }));
    expect(v.kind).toBe("REFUSED");
    expect(decide(v, choice())).toEqual({ action: "SKIP", why: "NEEDS_OVERRIDE" });
    expect(decide(v, choice({ canOverride: true }))).toEqual({ action: "SKIP", why: "OVERRIDE_REASON_MISSING" });
    expect(decide(v, choice({ canOverride: true, overrideReason: "short" }))).toEqual({ action: "SKIP", why: "OVERRIDE_REASON_MISSING" });
    expect(decide(v, choice({ canOverride: true, overrideReason: "customer asked to be called today" }))).toEqual({ action: "ASSIGN", override: true });
  });
  it("assigned to someone else is a warning: moved only on the explicit choice", () => {
    const v = verdictFor(facts({ openWith: { agentId: "a2", agentName: "Hadia" } }));
    expect(v.kind).toBe("ELSEWHERE");
    expect(v.elsewhere?.agentName).toBe("Hadia");
    expect(decide(v, choice())).toEqual({ action: "SKIP", why: "NEEDS_MOVE_CHOICE" });
    expect(decide(v, choice({ moveElsewhere: true }))).toEqual({ action: "MOVE", override: false });
  });
  it("already with this agent is left alone; a refused number that is also elsewhere needs both choices", () => {
    expect(decide(verdictFor(facts({ openWith: { agentId: "a1", agentName: "Me" } })), choice())).toEqual({ action: "SKIP", why: "NOTHING_TO_DO" });
    const both = verdictFor(facts({ reasons: [recent], openWith: { agentId: "a2", agentName: "Hadia" } }));
    expect(decide(both, choice({ canOverride: true, overrideReason: "customer asked to be called today" }))).toEqual({ action: "SKIP", why: "NEEDS_MOVE_CHOICE" });
    expect(decide(both, choice({ canOverride: true, overrideReason: "customer asked to be called today", moveElsewhere: true }))).toEqual({ action: "MOVE", override: true });
  });
});

describe("words for the record, the queue and the banner", () => {
  const base = { source: null, olderManual: false, assignDay: "2026-11-10", status: "PENDING", endReason: null, completedDay: null, today: "2026-11-12" };
  it("how it was assigned", () => {
    expect(howAssigned({ ...base, assignDay: "2026-11-12" })).toEqual({ label: "Daily engine", carriedDays: 0 });
    expect(howAssigned(base)).toEqual({ label: "Carried forward", carriedDays: 2 });
    expect(howAssigned({ ...base, status: "COMPLETED", completedDay: "2026-11-11" }).label).toBe("Daily engine");
    expect(howAssigned({ ...base, source: "MANUAL" }).label).toBe("Manual");
    expect(howAssigned({ ...base, source: null, olderManual: true }).label).toBe("Manual");
    expect(howAssigned({ ...base, source: "MOVED" }).label).toBe("Moved");
  });
  it("status words", () => {
    expect(statusLabel("PENDING", null)).toBe("Pending");
    expect(statusLabel("COMPLETED", null)).toBe("Called");
    expect(statusLabel("CANCELLED", "CARRY_LIMIT")).toBe("Returned to pool (over the carry-forward limit)");
    expect(statusLabel("CANCELLED", "MOVED")).toBe("Moved to another agent");
    expect(statusLabel("CANCELLED", null)).toBe("Returned to pool");
  });
  it("Monday to Saturday are working days", () => {
    expect(isWorkingDay("2026-11-09")).toBe(true); // Monday
    expect(isWorkingDay("2026-11-14")).toBe(true); // Saturday
    expect(isWorkingDay("2026-11-15")).toBe(false); // Sunday
  });
  const q = { newToday: 0, carried: 0, carriedHidden: 0, agentActive: true, onDuty: true, runToday: false, workingDay: true, workingDaysLimit: 3 };
  it("an empty queue says why", () => {
    expect(explainEmptyQueue({ ...q, newToday: 3 })).toBeNull();
    expect(explainEmptyQueue({ ...q, carried: 5 })).toBeNull();
    expect(explainEmptyQueue(q)).toBe("No numbers assigned yet today: ask your manager to run the daily assignment.");
    expect(explainEmptyQueue({ ...q, runToday: true })).toMatch(/ran but no numbers reached you/);
    expect(explainEmptyQueue({ ...q, runToday: true, carriedHidden: 40 })).toMatch(/went back to the pool/);
    expect(explainEmptyQueue({ ...q, onDuty: false })).toMatch(/off duty/);
    expect(explainEmptyQueue({ ...q, agentActive: false })).toMatch(/not active/);
    expect(explainEmptyQueue({ ...q, workingDay: false })).toMatch(/day off/);
  });
  it("the dashboard banner", () => {
    expect(assignmentBanner({ workingDay: true, runToday: false, agentsWithoutNumbers: [] })?.kind).toBe("NOT_RUN");
    expect(assignmentBanner({ workingDay: true, runToday: true, agentsWithoutNumbers: ["Hadia", "Haris"] })).toMatchObject({ kind: "MISSING_AGENTS" });
    expect(assignmentBanner({ workingDay: true, runToday: true, agentsWithoutNumbers: [] })).toBeNull();
    expect(assignmentBanner({ workingDay: false, runToday: false, agentsWithoutNumbers: [] })).toBeNull();
  });
  it("remaining: open now for today, assigned minus used for a past day", () => {
    expect(remainingFor({ isToday: true, pendingNow: 40, assigned: 100, used: 60 })).toBe(40);
    expect(remainingFor({ isToday: false, pendingNow: 40, assigned: 100, used: 60 })).toBe(40);
    expect(remainingFor({ isToday: false, pendingNow: 0, assigned: 10, used: 12 })).toBe(0);
  });
});
