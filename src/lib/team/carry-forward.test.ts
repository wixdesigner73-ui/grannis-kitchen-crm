import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { decideCarry, ineligibleBecause, summarizeCarry, type CarryInput } from "@/lib/team/carry-forward";
import { toCalendarData } from "@/lib/whatsapp/calendar-data";
import { instantFromKarachi, startOfKarachiDay, addCalendarDays } from "@/lib/time";

const EMPTY = { schedules: [], closures: [] }; // Monday to Saturday

// 2026-10-26 is a Monday.
function input(over: Partial<Omit<CarryInput, "customer">> & { customer?: Partial<CarryInput["customer"]> } = {}): CarryInput {
  const today = over.today ?? "2026-10-28";
  return {
    assignDate: "2026-10-26",
    today,
    endOfToday: startOfKarachiDay(addCalendarDays(today, 1)),
    recentOrderCutoff: startOfKarachiDay(addCalendarDays(today, -14)),
    maxWorkingDays: 3,
    calendar: EMPTY,
    agentActive: true,
    ...over,
    customer: { blacklisted: false, callingEligible: true, hasActiveStop: false, callPausedUntil: null, nextContactAt: null, lastOrderAt: null, ...over.customer },
  };
}

describe("carry forward: how long", () => {
  it("is kept on each of the 3 working days after it was given", () => {
    for (const today of ["2026-10-27", "2026-10-28", "2026-10-29"]) expect(decideCarry(input({ today })).keep, today).toBe(true);
  });
  it("goes back to the pool on the 4th working day", () => {
    const d = decideCarry(input({ today: "2026-10-30" }));
    expect(d).toMatchObject({ keep: false, reason: "CARRY_LIMIT" });
  });
  it("Sunday is not a working day, so it does not use up the limit", () => {
    // given Saturday 24th: Mon 26, Tue 27, Wed 28 are the 3 working days (Sunday 25th is skipped)
    expect(decideCarry(input({ assignDate: "2026-10-24", today: "2026-10-28" })).keep).toBe(true);
    expect(decideCarry(input({ assignDate: "2026-10-24", today: "2026-10-29" })).keep).toBe(false);
  });
  it("a closure day does not use up the limit either", () => {
    const calendar: CarryInput["calendar"] = { schedules: [], closures: [{ scope: "AGENTS", dateKey: "2026-10-27", kind: "HOLIDAY" }] };
    expect(decideCarry(input({ today: "2026-10-30", calendar })).keep).toBe(true);
  });
  it("a limit of 0 returns every carried number", () => {
    expect(decideCarry(input({ today: "2026-10-27", maxWorkingDays: 0 })).keep).toBe(false);
  });
});

describe("carry forward: the morning re-check", () => {
  const today = "2026-10-27";
  it.each([
    ["on the Stop list", { hasActiveStop: true }],
    ["blacklisted", { blacklisted: true }],
    ["not calling-eligible", { callingEligible: false }],
    ["paused", { callPausedUntil: "2026-11-02" }],
    ["ordered after being assigned", { lastOrderAt: instantFromKarachi("2026-10-26", 600) }],
    ["a callback set for a later day", { nextContactAt: instantFromKarachi("2026-10-29", 600) }],
  ])("returns a number that is %s", (_label, customer) => {
    expect(decideCarry(input({ today, customer }))).toMatchObject({ keep: false, reason: "NO_LONGER_ELIGIBLE" });
  });
  it("keeps a number whose pause ended today", () => {
    expect(decideCarry(input({ today, customer: { callPausedUntil: "2026-10-27" } })).keep).toBe(true);
  });
  it("keeps a number whose callback is due today or earlier", () => {
    expect(decideCarry(input({ today, customer: { nextContactAt: instantFromKarachi("2026-10-27", 1000) } })).keep).toBe(true);
    expect(decideCarry(input({ today, customer: { nextContactAt: instantFromKarachi("2026-10-20", 600) } })).keep).toBe(true);
  });
  it("keeps a number whose last order is older than the recent-order window", () => {
    expect(decideCarry(input({ today, customer: { lastOrderAt: instantFromKarachi("2026-09-01", 600) } })).keep).toBe(true);
  });
  it("a deactivated agent's numbers always return, whatever else is true", () => {
    expect(decideCarry(input({ today, agentActive: false }))).toMatchObject({ keep: false, reason: "AGENT_DEACTIVATED" });
  });
  it("a number that is both ineligible and too old is reported as ineligible (the more useful reason)", () => {
    expect(decideCarry(input({ today: "2026-10-31", customer: { blacklisted: true } }))).toMatchObject({ reason: "NO_LONGER_ELIGIBLE" });
  });
  it("gives a plain sentence", () => {
    expect(ineligibleBecause(input({ customer: { callPausedUntil: "2026-11-02" } }))).toBe("Paused until 2026-11-02");
    expect(ineligibleBecause(input())).toBeNull();
  });
});

describe("carry forward: summary", () => {
  it("counts kept and returned by reason", () => {
    const s = summarizeCarry([
      { keep: true },
      { keep: false, reason: "CARRY_LIMIT", detail: "" },
      { keep: false, reason: "CARRY_LIMIT", detail: "" },
      { keep: false, reason: "NO_LONGER_ELIGIBLE", detail: "" },
    ]);
    expect(s).toEqual({ total: 4, kept: 1, returned: 3, byReason: { AGENT_DEACTIVATED: 0, CARRY_LIMIT: 2, NO_LONGER_ELIGIBLE: 1 } });
  });
});

describe("carry forward: agent holidays from the duty calendar", () => {
  const holiday = (date: string, scope: "AGENTS" | "WHATSAPP" = "AGENTS") =>
    toCalendarData([], [{ scope, userId: null, date: new Date(`${date}T00:00:00Z`), kind: "HOLIDAY", startMinute: null, endMinute: null, label: "Test" }]);

  it("a holiday row from the database does not use up the limit (Tue 27 is a holiday: Wed, Thu, Fri, Sat are the 3 days after Mon 26)", () => {
    const calendar = holiday("2026-10-27");
    expect(decideCarry(input({ today: "2026-10-30", calendar })).keep).toBe(true);
    expect(decideCarry(input({ today: "2026-10-30" })).keep).toBe(false); // without the holiday the same day is over the limit
  });
  it("the WhatsApp operator's holiday does not count for agents", () => {
    expect(decideCarry(input({ today: "2026-10-30", calendar: holiday("2026-10-27", "WHATSAPP") })).keep).toBe(false);
  });
  it("the database side loads the real calendar instead of a fixed Monday to Saturday", () => {
    const src = readFileSync(path.join(process.cwd(), "src/lib/team/carry-db.ts"), "utf8");
    expect(src).not.toContain("AGENT_CALENDAR");
    expect(src).toContain('scope: "AGENTS", userId: null');
    expect(src).toContain("calendar,");
  });
});
