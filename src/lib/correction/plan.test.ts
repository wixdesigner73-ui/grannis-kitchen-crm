import { describe, expect, it } from "vitest";
import type { CalendarData } from "@/lib/calendar";
import { AGREED_DEFAULTS } from "@/lib/rules/defaults";
import type { DispositionRule } from "@/lib/rules/types";
import { instantFromKarachi, karachiDateKey } from "@/lib/time";
import {
  appliesToCustomer, checkCorrectionNote, consequencesToUndo, decideCorrection, planCorrectedState, streakBefore,
  type OldRuleFields,
} from "@/lib/correction/plan";

const calendar: CalendarData = { schedules: [], closures: [] };
// 2026-10-20 is a Tuesday. The wrong call was logged at 11:00 Karachi time.
const callAt = instantFromKarachi("2026-10-20", 11 * 60);
const OLD: Record<string, OldRuleFields> = {
  NO_ANSWER: { recontactDays: 1, isCallingEligible: true, isBlacklist: false },
  BUSY: { recontactDays: 0, isCallingEligible: true, isBlacklist: false },
  FOLLOW_UP: { recontactDays: 2, isCallingEligible: true, isBlacklist: false },
  NOT_INTERESTED: { recontactDays: 30, isCallingEligible: true, isBlacklist: false },
  DO_NOT_CALL_AGAIN: { recontactDays: null, isCallingEligible: false, isBlacklist: true },
  ALREADY_USING: { recontactDays: 14, isCallingEligible: true, isBlacklist: false },
};
const rule = (key: string): DispositionRule & OldRuleFields => ({ key, label: key, ...AGREED_DEFAULTS[key], ...(OLD[key] ?? { recontactDays: null, isCallingEligible: true, isBlacklist: false }) });
const plan = (key: string, over: Partial<Parameters<typeof planCorrectedState>[0]> = {}) =>
  planCorrectedState({ rulesOn: false, rule: rule(key), callAt, calendar, windowMinutes: 90, noAnswerStreakBefore: 0, note: "wrong button", reasonCode: null, followUpAt: null, ...over });
const ok = (r: ReturnType<typeof planCorrectedState>) => {
  if (!r.ok) throw new Error("expected ok, got: " + r.error);
  return r.state;
};
const day = (d: Date | null) => (d ? karachiDateKey(d) : null);

describe("decideCorrection", () => {
  const base = { oldKey: "NO_ANSWER", newKey: "BUSY", note: "agent pressed the wrong button", hasLiveOrder: false, voidConfirmed: false };
  it("accepts a plain correction", () => {
    expect(decideCorrection(base)).toEqual({ ok: true, note: "agent pressed the wrong button", voidOrder: false });
  });
  it("needs a real reason", () => {
    expect(decideCorrection({ ...base, note: "  " })).toMatchObject({ ok: false });
    expect(decideCorrection({ ...base, note: "oops" })).toMatchObject({ ok: false });
    expect(checkCorrectionNote("12345")).toEqual({ ok: true, note: "12345" });
  });
  it("refuses a correction to the same disposition", () => {
    expect(decideCorrection({ ...base, newKey: "NO_ANSWER" })).toMatchObject({ ok: false, error: expect.stringContaining("different") });
  });
  it("corrected to Ordered sends the user to Record a sale (even before a reason is written)", () => {
    expect(decideCorrection({ ...base, newKey: "ORDERED", note: "" })).toEqual({ ok: false, recordSale: true });
  });
  it("a wrong Ordered with a live order is voided, and only after the extra confirmation", () => {
    const wrongOrdered = { ...base, oldKey: "ORDERED", hasLiveOrder: true };
    expect(decideCorrection(wrongOrdered)).toMatchObject({ ok: false, error: expect.stringContaining("Tick the box") });
    expect(decideCorrection({ ...wrongOrdered, voidConfirmed: true })).toMatchObject({ ok: true, voidOrder: true });
  });
  it("an Ordered call whose order is already voided needs no second confirmation", () => {
    expect(decideCorrection({ ...base, oldKey: "ORDERED", hasLiveOrder: false })).toMatchObject({ ok: true, voidOrder: false });
  });
  it("only an Ordered call voids anything", () => {
    expect(decideCorrection({ ...base, hasLiveOrder: true })).toMatchObject({ ok: true, voidOrder: false });
  });
});

describe("streakBefore (rules mode)", () => {
  it("counts the no-answers immediately before, newest first", () => {
    expect(streakBefore([])).toBe(0);
    expect(streakBefore(["NO_ANSWER", "NO_ANSWER", "CONNECTED", "NO_ANSWER"])).toBe(2);
  });
  it("a Busy call neither adds nor resets", () => {
    expect(streakBefore(["BUSY", "NO_ANSWER", "BUSY", "NO_ANSWER", "CONNECTED"])).toBe(2);
  });
  it("a connected call, or a call from before the rules switch, starts the count again", () => {
    expect(streakBefore(["CONNECTED", "NO_ANSWER"])).toBe(0);
    expect(streakBefore([null, "NO_ANSWER"])).toBe(0);
  });
});

describe("planCorrectedState with RULES_MODE OFF (the status's own fields)", () => {
  it("a No Answer corrected to Not Interested: out for the old recontact interval, dated from the call", () => {
    const s = ok(plan("NOT_INTERESTED"));
    expect(s.currentStatusKey).toBe("NOT_INTERESTED");
    expect(s.lastCallOutcome).toBe("NOT_INTERESTED");
    expect(day(s.nextContactDate)).toBe("2026-11-19"); // 30 days after 20 Oct, not after today
    expect(s.blacklisted).toBe(false);
    expect(s.rules).toBeNull();
  });
  it("corrected to Do Not Call Again: blacklisted, not eligible, no next contact", () => {
    const s = ok(plan("DO_NOT_CALL_AGAIN"));
    expect(s).toMatchObject({ blacklisted: true, callingEligible: false, nextContactDate: null, callbackDue: null });
  });
  it("a Do Not Call Again corrected to No Answer: the customer is callable again", () => {
    const s = ok(plan("NO_ANSWER"));
    expect(s).toMatchObject({ blacklisted: false, callingEligible: true });
    expect(day(s.nextContactDate)).toBe("2026-10-21");
  });
  it("a Follow Up needs a date and keeps it for the contact date and the callback", () => {
    expect(plan("FOLLOW_UP")).toMatchObject({ ok: false });
    const due = instantFromKarachi("2026-10-27", 15 * 60);
    const s = ok(plan("FOLLOW_UP", { followUpAt: due }));
    expect(s.nextContactDate).toEqual(due);
    expect(s.callbackDue).toEqual(due);
  });
});

describe("planCorrectedState with RULES_MODE ON (the new rules, as if chosen at the original call time)", () => {
  const on = (key: string, over: Partial<Parameters<typeof planCorrectedState>[0]> = {}) => ok(plan(key, { rulesOn: true, ...over }));
  it("No Answer: next working day in another time window, dated from the call day", () => {
    const s = on("NO_ANSWER");
    expect(day(s.nextContactDate)).toBe("2026-10-21");
    expect(s.rules).toMatchObject({ result: "NO_ANSWER", noAnswerStreak: 1, avoidWindowKey: s.rules?.timeWindowKey });
  });
  it("the third no-answer in a row starts the long pause", () => {
    const s = on("NO_ANSWER", { noAnswerStreakBefore: 2 });
    expect(s.rules).toMatchObject({ noAnswerStreak: 0 });
    expect(s.rules?.callPausedUntil).toBe("2026-10-28"); // 7 working days (Mon to Sat) after Tuesday 20 Oct
  });
  it("Not Interested pauses 60 working days and needs a reason code", () => {
    expect(plan("NOT_INTERESTED", { rulesOn: true })).toMatchObject({ ok: false });
    const s = on("NOT_INTERESTED", { reasonCode: "price" });
    expect(s.rules?.callPausedUntil).toBe("2026-12-29"); // 60 working days = ten Mon-Sat weeks
    expect(s.rules?.pauseReasonKey).toBe("NOT_INTERESTED");
  });
  it("Do Not Call Again goes to the Stop list with no pause", () => {
    const s = on("DO_NOT_CALL_AGAIN");
    expect(s).toMatchObject({ stop: "DONT_CALL_AGAIN", blacklisted: true, callingEligible: false, nextContactDate: null });
  });
  it("a Follow Up creates the callback on the entered date", () => {
    const due = instantFromKarachi("2026-10-27", 15 * 60);
    expect(plan("FOLLOW_UP", { rulesOn: true })).toMatchObject({ ok: false });
    const s = on("FOLLOW_UP", { followUpAt: due });
    expect(s.callbackDue).toEqual(due);
  });
  it("a pause that is already over just means the customer is due again", () => {
    const old = instantFromKarachi("2026-08-03", 11 * 60);
    const s = on("ALREADY_USING", { callAt: old });
    expect(s.nextContactDate && s.nextContactDate.getTime() < Date.now()).toBe(true);
  });
});

describe("what a correction leaves in place", () => {
  it("only the customer's latest call changes the customer", () => {
    expect(appliesToCustomer("c3", "c3")).toBe(true);
    expect(appliesToCustomer("c2", "c3")).toBe(false);
    expect(appliesToCustomer("c2", null)).toBe(false);
  });
  it("the old callback and Stop list entry are undone when the call had them", () => {
    expect(consequencesToUndo({ hasOpenCallbackFromCall: true, hasActiveStopEntryFromCall: false })).toEqual({ cancelCallback: true, clearStopEntry: false });
    expect(consequencesToUndo({ hasOpenCallbackFromCall: false, hasActiveStopEntryFromCall: true })).toEqual({ cancelCallback: false, clearStopEntry: true });
  });
});
