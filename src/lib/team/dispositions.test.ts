import { describe, expect, it } from "vitest";
import { isNoAnswerKey, planTeamDispositions, TEAM_DISPOSITIONS } from "@/lib/team/dispositions";
import { applyDisposition, resultFor } from "@/lib/rules/apply-disposition";
import { AGREED_DEFAULTS } from "@/lib/rules/defaults";

const EMPTY = { schedules: [], closures: [] }; // Monday to Saturday 09:00 to 18:00
// Wednesday 28 Oct 2026, 11:00 Karachi.
const NOW = new Date("2026-10-28T06:00:00Z");

const live = [
  { key: "NO_ANSWER", recontactDays: 7, isCallingEligible: true, isBlacklist: false },
  { key: "BUSY", recontactDays: 3, isCallingEligible: true, isBlacklist: false },
];

describe("planTeamDispositions", () => {
  it("copies the live No Answer and Busy values for Power Off and Call Dropped", () => {
    const plan = planTeamDispositions([{ key: "NO_ANSWER", recontactDays: 5, isCallingEligible: true, isBlacklist: false }, { key: "BUSY", recontactDays: 2, isCallingEligible: true, isBlacklist: false }]);
    expect(plan.toInsert.find((r) => r.key === "POWER_OFF")).toMatchObject({ recontactDays: 5, isCallingEligible: true, isBlacklist: false });
    expect(plan.toInsert.find((r) => r.key === "CALL_DROPPED")).toMatchObject({ recontactDays: 2 });
  });
  it("Already Called is 3 days, calling-eligible and not blacklisted (never the Stop list)", () => {
    const row = planTeamDispositions(live).toInsert.find((r) => r.key === "ALREADY_CALLED")!;
    expect(row).toMatchObject({ recontactDays: 3, isCallingEligible: true, isBlacklist: false, stopReason: null, isFixedStop: false, retryMode: "FIXED_WORKING_DAYS", pauseWorkingDays: 3 });
  });
  it("falls back to the agreed values when No Answer or Busy is missing", () => {
    const plan = planTeamDispositions([]);
    expect(plan.toInsert.map((r) => [r.key, r.recontactDays])).toEqual([["POWER_OFF", 7], ["CALL_DROPPED", 3], ["ALREADY_CALLED", 3]]);
  });
  it("never touches a row that already exists", () => {
    const plan = planTeamDispositions([...live, { key: "POWER_OFF", recontactDays: 99, isCallingEligible: false, isBlacklist: false }]);
    expect(plan.alreadyThere).toEqual(["POWER_OFF"]);
    expect(plan.toInsert.map((r) => r.key)).toEqual(["CALL_DROPPED", "ALREADY_CALLED"]);
  });
  it("is empty when all three exist", () => {
    const all = TEAM_DISPOSITIONS.map((d) => ({ key: d.key, recontactDays: 1, isCallingEligible: true, isBlacklist: false }));
    expect(planTeamDispositions(all)).toEqual({ toInsert: [], alreadyThere: ["POWER_OFF", "CALL_DROPPED", "ALREADY_CALLED"] });
  });
  it("sort orders do not clash with the existing ones (0 to 11)", () => {
    for (const d of TEAM_DISPOSITIONS) expect(d.sortOrder).toBeGreaterThan(11);
  });
});

describe("the agreed defaults include the three new dispositions", () => {
  it("are in AGREED_DEFAULTS with the same rule fields the add button writes", () => {
    for (const d of TEAM_DISPOSITIONS) expect(AGREED_DEFAULTS[d.key]).toEqual(d.rule);
  });
});

describe("with the rules ON", () => {
  const rule = (key: string) => {
    const d = TEAM_DISPOSITIONS.find((x) => x.key === key)!;
    return { key: d.key, label: d.label, ...d.rule };
  };
  const base = { now: NOW, calendar: EMPTY, windowMinutes: 120 };

  it("Power Off counts as no answer", () => {
    expect(resultFor("POWER_OFF")).toBe("NO_ANSWER");
    expect(isNoAnswerKey("POWER_OFF")).toBe(true);
    expect(isNoAnswerKey("BUSY")).toBe(false);
  });
  it("Power Off: next working day, in a different window than the failed call", () => {
    const e = applyDisposition({ ...base, rule: rule("POWER_OFF"), noAnswerStreak: 0 });
    expect(e).toMatchObject({ ok: true, result: "NO_ANSWER", noAnswerStreak: 1, stop: null, pausedUntil: null });
    if (e.ok) {
      expect(e.avoidWindowKey).toBe(e.timeWindowKey);
      expect(e.nextContactAt?.toISOString().slice(0, 10)).toBe("2026-10-29");
    }
  });
  it("Power Off adds to the no-answer streak, and the third one gives the 7-working-day pause", () => {
    const e = applyDisposition({ ...base, rule: rule("POWER_OFF"), noAnswerStreak: 2 });
    expect(e).toMatchObject({ ok: true, longPause: true, noAnswerStreak: 0 });
    if (e.ok) expect(e.pausedUntil).toBe("2026-11-05"); // 7 working days after Wed 28 Oct (Saturdays count, Sundays do not)
  });
  it("two No Answers and a Power Off make the third", () => {
    const e = applyDisposition({ ...base, rule: rule("POWER_OFF"), noAnswerStreak: 2 });
    expect(e.ok && e.longPause).toBe(true);
  });
  it("Call Dropped counts as connected (resets the streak) and retries about 30 minutes later", () => {
    const e = applyDisposition({ ...base, rule: rule("CALL_DROPPED"), noAnswerStreak: 2 });
    expect(e).toMatchObject({ ok: true, result: "CONNECTED", noAnswerStreak: 0, stop: null });
    if (e.ok) expect(e.nextContactAt?.getTime()).toBe(NOW.getTime() + 30 * 60_000);
  });
  it("Call Dropped late in the day retries the next working day", () => {
    const late = new Date("2026-10-28T12:40:00Z"); // 17:40 Karachi: 30 minutes later is after 18:00
    const e = applyDisposition({ ...base, now: late, rule: rule("CALL_DROPPED"), noAnswerStreak: 0 });
    expect(e.ok && e.nextContactAt?.toISOString().slice(0, 10)).toBe("2026-10-29");
  });
  it("Already Called pauses 3 working days and does not go to the Stop list", () => {
    const e = applyDisposition({ ...base, rule: rule("ALREADY_CALLED"), noAnswerStreak: 1 });
    expect(e).toMatchObject({ ok: true, stop: null, callback: null, pausedUntil: "2026-10-31" });
  });
});
