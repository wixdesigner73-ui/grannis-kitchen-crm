import { describe, expect, it } from "vitest";
import { AGREED_DEFAULTS, NEW_RULES, defaultsPreview, hasChanges } from "@/lib/rules/defaults";
import { EMPTY_RULE_FIELDS, type DispositionRule } from "@/lib/rules/types";

const old = (key: string): DispositionRule => ({ key, label: key, ...EMPTY_RULE_FIELDS });

describe("agreed defaults (requirements 5.1)", () => {
  it("pause times", () => {
    expect(AGREED_DEFAULTS.NOT_INTERESTED).toMatchObject({ retryMode: "FIXED_WORKING_DAYS", pauseWorkingDays: 60, reasonRequired: true });
    expect(AGREED_DEFAULTS.ALREADY_USING).toMatchObject({ pauseWorkingDays: 20 });
    expect(AGREED_DEFAULTS.DETAILS_ON_WHATSAPP).toMatchObject({ pauseWorkingDays: 3, pausesWhatsapp: true });
    expect(AGREED_DEFAULTS.ORDER_FROM_WEBSITE).toMatchObject({ pauseWorkingDays: 5, pausesWhatsapp: true, earnsCommission: false, createsPendingSale: false });
    expect(AGREED_DEFAULTS.NO_ANSWER).toMatchObject({ retryMode: "NEXT_WORKING_DAY_OTHER_WINDOW", attemptsBeforeLongPause: 3, longPauseWorkingDays: 7 });
    expect(AGREED_DEFAULTS.BUSY).toMatchObject({ retryMode: "SAME_DAY_LATER_OR_NEXT_DAY", retryAfterMinutes: 120 });
    expect(AGREED_DEFAULTS.FOLLOW_UP).toMatchObject({ callbackRequired: true });
    expect(AGREED_DEFAULTS.ORDERED).toMatchObject({ createsPendingSale: true, earnsCommission: true });
  });
  it("Don't Call Again, Wrong Number and Complaint always go to the Stop list and have no pause", () => {
    for (const [key, reason] of [["DO_NOT_CALL_AGAIN", "DONT_CALL_AGAIN"], ["WRONG_NUMBER", "WRONG_NUMBER"], ["COMPLAINT", "COMPLAINT"]]) {
      expect(AGREED_DEFAULTS[key], key).toMatchObject({ stopReason: reason, isFixedStop: true, retryMode: null, pauseWorkingDays: null });
    }
    expect(AGREED_DEFAULTS.COMPLAINT.noteRequired).toBe(true);
  });
  it("the two new outcomes are listed with their own rules", () => {
    expect(NEW_RULES.map((r) => r.key)).toEqual(["WRONG_NUMBER", "COMPLAINT"]);
    expect(Object.keys(AGREED_DEFAULTS)).toEqual(expect.arrayContaining(NEW_RULES.map((r) => r.key)));
  });
});

describe("defaultsPreview", () => {
  it("lists every changed field with its old and new value", () => {
    const [change] = defaultsPreview([old("NO_ANSWER")]);
    expect(change.key).toBe("NO_ANSWER");
    expect(change.changes.retryMode).toEqual({ from: null, to: "NEXT_WORKING_DAY_OTHER_WINDOW" });
    expect(change.changes.attemptsBeforeLongPause).toEqual({ from: null, to: 3 });
    expect(hasChanges(change)).toBe(true);
  });
  it("a rule that already matches has no changes", () => {
    const current: DispositionRule = { key: "BUSY", label: "Busy", ...AGREED_DEFAULTS.BUSY };
    expect(hasChanges(defaultsPreview([current])[0])).toBe(false);
  });
  it("shows a rule the Owner has edited, so nothing is overwritten unseen", () => {
    const edited: DispositionRule = { key: "NOT_INTERESTED", label: "Not Interested", ...AGREED_DEFAULTS.NOT_INTERESTED, pauseWorkingDays: 45 };
    expect(defaultsPreview([edited])[0].changes).toEqual({ pauseWorkingDays: { from: 45, to: 60 } });
  });
  it("leaves rules without an agreed default alone", () => {
    expect(defaultsPreview([old("NEW"), old("SOMETHING_CUSTOM")])).toEqual([]);
  });
});
