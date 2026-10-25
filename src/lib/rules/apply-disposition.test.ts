import { describe, expect, it } from "vitest";
import type { CalendarData } from "@/lib/calendar";
import { instantFromKarachi, karachiDateKey } from "@/lib/time";
import { AGREED_DEFAULTS } from "@/lib/rules/defaults";
import { applyDisposition, differentWindowStart, isPausedOn, resultFor, windowIndexAt, windowKeyFor, windowStart, type DispositionInput } from "@/lib/rules/apply-disposition";
import type { DispositionRule } from "@/lib/rules/types";

// Default calendar: agents Monday to Saturday 09:00 to 18:00, no holidays. 2026-10-20 is a Tuesday, 24 a Saturday, 25 a Sunday.
const calendar: CalendarData = { schedules: [], closures: [] };
const at = (key: string, hour: number, minute = 0) => instantFromKarachi(key, hour * 60 + minute);
const rule = (key: string): DispositionRule => ({ key, label: key, ...AGREED_DEFAULTS[key] });
const run = (key: string, now: Date, over: Partial<DispositionInput> = {}) =>
  applyDisposition({ rule: rule(key), now, calendar, windowMinutes: 90, noAnswerStreak: 0, ...over });
const ok = (e: ReturnType<typeof applyDisposition>) => {
  if (!e.ok) throw new Error(`expected ok, got: ${e.error}`);
  return e;
};
const day = (d: Date | null) => (d ? karachiDateKey(d) : null);
const time = (d: Date | null) => (d ? `${karachiDateKey(d)} ${d.toLocaleTimeString("en-GB", { timeZone: "Asia/Karachi", hour: "2-digit", minute: "2-digit" })}` : null);

describe("time windows", () => {
  it("cuts the duty hours into 90-minute windows", () => {
    expect(windowKeyFor(at("2026-10-20", 9), calendar, 90)).toBe("W0");
    expect(windowKeyFor(at("2026-10-20", 10, 29), calendar, 90)).toBe("W0");
    expect(windowKeyFor(at("2026-10-20", 10, 30), calendar, 90)).toBe("W1");
    expect(windowKeyFor(at("2026-10-20", 17, 59), calendar, 90)).toBe("W5");
  });
  it("outside duty hours it uses the nearest window", () => {
    expect(windowIndexAt(at("2026-10-20", 7), calendar, 90)).toBe(0);
    expect(windowIndexAt(at("2026-10-20", 19), calendar, 90)).toBe(5);
    expect(windowIndexAt(at("2026-10-25", 11), calendar, 90)).toBe(0); // Sunday
  });
  it("a window starts at its own time, or at the opening time if it no longer fits", () => {
    expect(time(windowStart("2026-10-21", 2, calendar, 90))).toBe("2026-10-21 12:00");
    expect(time(windowStart("2026-10-21", 9, calendar, 90))).toBe("2026-10-21 09:00");
  });
  it("picks the first window that is not the one to avoid", () => {
    expect(differentWindowStart("2026-10-21", "W0", calendar, 90)).toMatchObject({ key: "W1" });
    expect(differentWindowStart("2026-10-21", "W3", calendar, 90)).toMatchObject({ key: "W0" });
    expect(differentWindowStart("2026-10-21", null, calendar, 90)).toMatchObject({ key: "W0" });
  });
  it("with only one window a day there is nothing different to pick", () => {
    expect(differentWindowStart("2026-10-21", "W0", calendar, 600)).toMatchObject({ key: "W0" });
  });
});

describe("result of each outcome", () => {
  it("No Answer and Busy are their own results; everything else is a connected call", () => {
    expect(resultFor("NO_ANSWER")).toBe("NO_ANSWER");
    expect(resultFor("BUSY")).toBe("BUSY");
    for (const key of ["ORDERED", "FOLLOW_UP", "NOT_INTERESTED", "ALREADY_USING", "COMPLAINT"]) expect(resultFor(key)).toBe("CONNECTED");
  });
});

describe("No Answer", () => {
  it("retries the next working day in a DIFFERENT window", () => {
    const e = ok(run("NO_ANSWER", at("2026-10-20", 10)));
    expect(e).toMatchObject({ result: "NO_ANSWER", noAnswerStreak: 1, avoidWindowKey: "W0", timeWindowKey: "W0", pausedUntil: null, stop: null, longPause: false });
    expect(time(e.nextContactAt)).toBe("2026-10-21 10:30");
  });
  it("a call made in a later window goes back to the first window next time", () => {
    const e = ok(run("NO_ANSWER", at("2026-10-20", 11)));
    expect(e.timeWindowKey).toBe("W1");
    expect(time(e.nextContactAt)).toBe("2026-10-21 09:00");
  });
  it("skips Sunday", () => {
    expect(day(ok(run("NO_ANSWER", at("2026-10-24", 15))).nextContactAt)).toBe("2026-10-26");
  });
  it("a call logged on a Sunday retries on Monday", () => {
    expect(time(ok(run("NO_ANSWER", at("2026-10-25", 11))).nextContactAt)).toBe("2026-10-26 10:30");
  });
  it("the third no-answer in a row pauses 7 working days and starts the count again", () => {
    const e = ok(run("NO_ANSWER", at("2026-10-20", 10), { noAnswerStreak: 2 }));
    expect(e).toMatchObject({ longPause: true, noAnswerStreak: 0, pausedUntil: "2026-10-28", avoidWindowKey: null });
    expect(time(e.nextContactAt)).toBe("2026-10-28 09:00");
  });
  it("the second no-answer is still a normal retry", () => {
    expect(ok(run("NO_ANSWER", at("2026-10-20", 10), { noAnswerStreak: 1 }))).toMatchObject({ longPause: false, noAnswerStreak: 2 });
  });
  it("the number of attempts and the long pause come from the rule", () => {
    const custom: DispositionRule = { ...rule("NO_ANSWER"), attemptsBeforeLongPause: 2, longPauseWorkingDays: 3 };
    const e = ok(applyDisposition({ rule: custom, now: at("2026-10-20", 10), calendar, windowMinutes: 90, noAnswerStreak: 1 }));
    expect(e).toMatchObject({ longPause: true, pausedUntil: "2026-10-23" });
  });
  it("a holiday is not a working day", () => {
    const withHoliday: CalendarData = { schedules: [], closures: [{ scope: "AGENTS", dateKey: "2026-10-21", kind: "HOLIDAY" }] };
    const e = ok(applyDisposition({ rule: rule("NO_ANSWER"), now: at("2026-10-20", 10), calendar: withHoliday, windowMinutes: 90, noAnswerStreak: 0 }));
    expect(day(e.nextContactAt)).toBe("2026-10-22");
  });
});

describe("Busy", () => {
  it("retries about two hours later the same day", () => {
    const e = ok(run("BUSY", at("2026-10-20", 10)));
    expect(e).toMatchObject({ result: "BUSY", pausedUntil: null });
    expect(time(e.nextContactAt)).toBe("2026-10-20 12:00");
  });
  it("late in the day it waits for the next working day's opening", () => {
    expect(time(ok(run("BUSY", at("2026-10-20", 17))).nextContactAt)).toBe("2026-10-21 09:00");
  });
  it("on Saturday afternoon that is Monday", () => {
    expect(time(ok(run("BUSY", at("2026-10-24", 16, 30))).nextContactAt)).toBe("2026-10-26 09:00");
  });
  it("neither adds to nor resets the no-answer count", () => {
    expect(ok(run("BUSY", at("2026-10-20", 10), { noAnswerStreak: 2 })).noAnswerStreak).toBe(2);
  });
  it("the delay is a rule value", () => {
    const custom: DispositionRule = { ...rule("BUSY"), retryAfterMinutes: 30 };
    const e = ok(applyDisposition({ rule: custom, now: at("2026-10-20", 10), calendar, windowMinutes: 90, noAnswerStreak: 0 }));
    expect(time(e.nextContactAt)).toBe("2026-10-20 10:30");
  });
});

describe("a connected call", () => {
  it("resets the no-answer count", () => {
    expect(ok(run("ALREADY_USING", at("2026-10-20", 10), { noAnswerStreak: 2 })).noAnswerStreak).toBe(0);
  });
});

describe("fixed pauses in WORKING days", () => {
  it("Not Interested: 60 working days, and a reason is required", () => {
    expect(run("NOT_INTERESTED", at("2026-10-20", 10)).ok).toBe(false);
    expect(run("NOT_INTERESTED", at("2026-10-20", 10), { reasonCode: "weather" }).ok).toBe(false);
    const e = ok(run("NOT_INTERESTED", at("2026-10-20", 10), { reasonCode: "price" }));
    expect(e.pausedUntil).toBe("2026-12-29");
    expect(time(e.nextContactAt)).toBe("2026-12-29 09:00");
  });
  it.each(["price", "taste", "health", "other"])("accepts the reason %s", (reasonCode) => {
    expect(run("NOT_INTERESTED", at("2026-10-20", 10), { reasonCode }).ok).toBe(true);
  });
  it("Already Using: 20 working days", () => {
    expect(ok(run("ALREADY_USING", at("2026-10-20", 10))).pausedUntil).toBe("2026-11-12");
  });
  it("Details on WhatsApp: 3 working days, no bulk WhatsApp meanwhile", () => {
    expect(ok(run("DETAILS_ON_WHATSAPP", at("2026-10-20", 10)))).toMatchObject({ pausedUntil: "2026-10-23", whatsappPausedUntil: "2026-10-23" });
  });
  it("Order from Website: 5 working days with no calls and no WhatsApp", () => {
    expect(ok(run("ORDER_FROM_WEBSITE", at("2026-10-20", 10)))).toMatchObject({ pausedUntil: "2026-10-26", whatsappPausedUntil: "2026-10-26", stop: null, callback: null });
  });
  it("a pause counted from a Sunday starts from the next working day", () => {
    expect(ok(run("DETAILS_ON_WHATSAPP", at("2026-10-25", 11))).pausedUntil).toBe("2026-10-28"); // Mon, Tue, Wed
  });
  it("a rule without a WhatsApp pause leaves WhatsApp alone", () => {
    expect(ok(run("ALREADY_USING", at("2026-10-20", 10))).whatsappPausedUntil).toBeNull();
  });
});

describe("Follow Up", () => {
  it("needs a callback date and time in the future", () => {
    expect(run("FOLLOW_UP", at("2026-10-20", 10)).ok).toBe(false);
    expect(run("FOLLOW_UP", at("2026-10-20", 10), { followUpAt: at("2026-10-20", 9) }).ok).toBe(false);
    expect(run("FOLLOW_UP", at("2026-10-20", 10), { followUpAt: new Date("nonsense") }).ok).toBe(false);
  });
  it("makes the callback and keeps the customer for it", () => {
    const e = ok(run("FOLLOW_UP", at("2026-10-20", 10), { followUpAt: at("2026-10-22", 15) }));
    expect(time(e.callback?.dueAt ?? null)).toBe("2026-10-22 15:00");
    expect(e.callback?.moved).toBe(false);
    expect(e.nextContactAt).toEqual(e.callback?.dueAt);
    expect(e.pausedUntil).toBeNull();
  });
  it("a callback set for a Sunday moves to Monday's opening and says so", () => {
    const e = ok(run("FOLLOW_UP", at("2026-10-20", 10), { followUpAt: at("2026-10-25", 11) }));
    expect(time(e.callback?.dueAt ?? null)).toBe("2026-10-26 09:00");
    expect(e.callback?.moved).toBe(true);
  });
  it("a callback before opening moves to opening", () => {
    const e = ok(run("FOLLOW_UP", at("2026-10-20", 10), { followUpAt: at("2026-10-22", 7) }));
    expect(time(e.callback?.dueAt ?? null)).toBe("2026-10-22 09:00");
  });
});

describe("the Stop list outcomes", () => {
  it("Don't Call Again goes to the Stop list, with no pause and no callback", () => {
    expect(ok(run("DO_NOT_CALL_AGAIN", at("2026-10-20", 10)))).toMatchObject({ stop: "DONT_CALL_AGAIN", nextContactAt: null, pausedUntil: null, callback: null });
  });
  it("Wrong Number goes to the Stop list", () => {
    expect(ok(run("WRONG_NUMBER", at("2026-10-20", 10))).stop).toBe("WRONG_NUMBER");
  });
  it("Complaint needs a note, then goes to the Stop list", () => {
    expect(run("COMPLAINT", at("2026-10-20", 10)).ok).toBe(false);
    expect(run("COMPLAINT", at("2026-10-20", 10), { note: "  " }).ok).toBe(false);
    expect(run("COMPLAINT", at("2026-10-20", 10), { note: "ab" }).ok).toBe(false);
    expect(ok(run("COMPLAINT", at("2026-10-20", 10), { note: "Pack arrived damaged" })).stop).toBe("COMPLAINT");
  });
  it("a fixed stop cannot be turned into a pause, whatever the other fields say", () => {
    const sneaky: DispositionRule = { ...rule("DO_NOT_CALL_AGAIN"), retryMode: "FIXED_WORKING_DAYS", pauseWorkingDays: 5 };
    const e = ok(applyDisposition({ rule: sneaky, now: at("2026-10-20", 10), calendar, windowMinutes: 90, noAnswerStreak: 0 }));
    expect(e).toMatchObject({ stop: "DONT_CALL_AGAIN", nextContactAt: null, pausedUntil: null });
  });
});

describe("Ordered", () => {
  it("has no pause and no automatic recontact (the pending sale comes in T10)", () => {
    expect(ok(run("ORDERED", at("2026-10-20", 10)))).toMatchObject({ result: "CONNECTED", nextContactAt: null, pausedUntil: null, stop: null, callback: null });
  });
});

describe("isPausedOn", () => {
  it("is paused before the first day they may be called, not on it", () => {
    expect(isPausedOn("2026-10-26", "2026-10-25")).toBe(true);
    expect(isPausedOn("2026-10-26", "2026-10-26")).toBe(false);
    expect(isPausedOn(null, "2026-10-26")).toBe(false);
  });
});
