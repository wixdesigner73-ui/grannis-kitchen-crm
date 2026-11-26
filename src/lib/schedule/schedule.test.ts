import { describe, expect, it } from "vitest";
import { OVERDUE_GRACE_MINUTES, decideScheduledRun, isOverdue, timeToMinutes } from "@/lib/schedule/decide";
import { MIN_SECRET_LENGTH, isAuthorizedCron } from "@/lib/schedule/cron-auth";

const base = { switchOn: true, workingDay: true, minutesNow: 8 * 60 + 40, runTime: "08:30", ranToday: false };

describe("timeToMinutes", () => {
  it("converts HH:MM", () => {
    expect(timeToMinutes("00:00")).toBe(0);
    expect(timeToMinutes("08:30")).toBe(510);
    expect(timeToMinutes("23:59")).toBe(1439);
  });
  it("rejects anything else", () => {
    for (const bad of ["8:30", "24:00", "08:60", "", "0830", "08:30:00"]) expect(() => timeToMinutes(bad), bad).toThrow();
  });
});

describe("decideScheduledRun", () => {
  it("runs on a working day after the run time when nothing ran yet", () => {
    expect(decideScheduledRun(base)).toEqual({ action: "RUN" });
  });
  it("runs exactly at the run time", () => {
    expect(decideScheduledRun({ ...base, minutesNow: 510 })).toEqual({ action: "RUN" });
  });
  it("does nothing one minute before the run time", () => {
    expect(decideScheduledRun({ ...base, minutesNow: 509 })).toEqual({ action: "SKIP", reason: "TOO_EARLY" });
  });
  it("a late call still runs (a failed or missed attempt is retried all day)", () => {
    expect(decideScheduledRun({ ...base, minutesNow: 15 * 60 })).toEqual({ action: "RUN" });
    expect(decideScheduledRun({ ...base, minutesNow: 23 * 60 + 59 })).toEqual({ action: "RUN" });
  });
  it("does nothing with the switch OFF, whatever else is true", () => {
    expect(decideScheduledRun({ ...base, switchOn: false })).toEqual({ action: "SKIP", reason: "SWITCH_OFF" });
    expect(decideScheduledRun({ ...base, switchOn: false, workingDay: false, ranToday: true })).toEqual({ action: "SKIP", reason: "SWITCH_OFF" });
  });
  it("does nothing on a day off", () => {
    expect(decideScheduledRun({ ...base, workingDay: false })).toEqual({ action: "SKIP", reason: "NOT_WORKING_DAY" });
  });
  it("is safe to call twice: once it ran today (by hand or by the scheduler) it never runs again", () => {
    expect(decideScheduledRun({ ...base, ranToday: true })).toEqual({ action: "SKIP", reason: "ALREADY_RAN" });
    expect(decideScheduledRun({ ...base, ranToday: true, minutesNow: 100 })).toEqual({ action: "SKIP", reason: "ALREADY_RAN" });
  });
  it("follows the Setting: a different run time moves the run", () => {
    expect(decideScheduledRun({ ...base, runTime: "10:00" })).toEqual({ action: "SKIP", reason: "TOO_EARLY" });
    expect(decideScheduledRun({ ...base, runTime: "08:00" })).toEqual({ action: "RUN" });
  });
});

describe("isOverdue", () => {
  it("is false until the grace has passed", () => {
    expect(isOverdue({ minutesNow: 510, runTime: "08:30" })).toBe(false);
    expect(isOverdue({ minutesNow: 510 + OVERDUE_GRACE_MINUTES - 1, runTime: "08:30" })).toBe(false);
  });
  it("is true from the run time plus the grace", () => {
    expect(isOverdue({ minutesNow: 510 + OVERDUE_GRACE_MINUTES, runTime: "08:30" })).toBe(true);
  });
  it("takes a custom grace", () => {
    expect(isOverdue({ minutesNow: 520, runTime: "08:30", graceMinutes: 10 })).toBe(true);
  });
});

describe("isAuthorizedCron", () => {
  const secret = "s".repeat(40);
  it("accepts the right secret", () => {
    expect(isAuthorizedCron(`Bearer ${secret}`, secret)).toBe(true);
  });
  it("refuses a wrong, missing or malformed header", () => {
    expect(isAuthorizedCron(`Bearer ${secret}x`, secret)).toBe(false);
    expect(isAuthorizedCron(`Bearer ${"t".repeat(40)}`, secret)).toBe(false);
    expect(isAuthorizedCron(null, secret)).toBe(false);
    expect(isAuthorizedCron(undefined, secret)).toBe(false);
    expect(isAuthorizedCron("", secret)).toBe(false);
    expect(isAuthorizedCron(secret, secret)).toBe(false); // no "Bearer "
    expect(isAuthorizedCron(`bearer ${secret}`, secret)).toBe(false);
    expect(isAuthorizedCron(`Bearer ${secret} extra`, secret)).toBe(false);
    expect(isAuthorizedCron("Bearer ", secret)).toBe(false);
  });
  it("refuses everything when the secret is not set or is too short, even a matching header", () => {
    expect(isAuthorizedCron("Bearer abc", "abc")).toBe(false);
    expect(isAuthorizedCron(`Bearer ${"a".repeat(MIN_SECRET_LENGTH - 1)}`, "a".repeat(MIN_SECRET_LENGTH - 1))).toBe(false);
    expect(isAuthorizedCron(`Bearer ${secret}`, undefined)).toBe(false);
    expect(isAuthorizedCron(`Bearer ${secret}`, "")).toBe(false);
  });
  it("accepts a secret of exactly the minimum length", () => {
    const s = "k".repeat(MIN_SECRET_LENGTH);
    expect(isAuthorizedCron(`Bearer ${s}`, s)).toBe(true);
  });
});
