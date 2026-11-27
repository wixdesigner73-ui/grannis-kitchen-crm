import { describe, expect, it } from "vitest";
import { agentDay, dayOffText } from "@/lib/schedule/agent-day";
import { decideScheduledRun } from "@/lib/schedule/decide";
import { dateKeyToDbDate } from "@/lib/time";

const closure = (date: string, over: Record<string, unknown> = {}) => ({
  scope: "AGENTS" as const, userId: null as string | null, date: dateKeyToDbDate(date), kind: "HOLIDAY" as const, startMinute: null as number | null, endMinute: null as number | null, label: "Eid" as string | null, ...over,
});

// 2026-11-26 is a Thursday, 2026-11-29 a Sunday.
describe("the agents' working day", () => {
  it("with no rows: Monday to Saturday work, Sunday is off", () => {
    expect(agentDay("2026-11-26", [], []).working).toBe(true);
    expect(agentDay("2026-11-28", [], []).working).toBe(true); // Saturday
    expect(agentDay("2026-11-29", [], []).working).toBe(false);
    expect(agentDay("2026-11-29", [], []).reason).toBe("DEFAULT_SCHEDULE");
  });

  it("a holiday on the agents' calendar is not a working day, with its name", () => {
    const d = agentDay("2026-11-26", [], [closure("2026-11-26")]);
    expect(d).toEqual({ working: false, reason: "GROUP_HOLIDAY", label: "Eid" });
    expect(dayOffText(d)).toContain("holiday");
    expect(dayOffText(d)).toContain("Eid");
  });

  it("the day before and after a holiday are normal", () => {
    const rows = [closure("2026-11-26")];
    expect(agentDay("2026-11-25", [], rows).working).toBe(true);
    expect(agentDay("2026-11-27", [], rows).working).toBe(true);
  });

  it("a day off and a leave entry for the whole group also stop the day", () => {
    expect(agentDay("2026-11-26", [], [closure("2026-11-26", { kind: "DAY_OFF" })]).working).toBe(false);
    expect(agentDay("2026-11-26", [], [closure("2026-11-26", { kind: "LEAVE" })]).working).toBe(false);
  });

  it("a short shift keeps it a working day", () => {
    expect(agentDay("2026-11-26", [], [closure("2026-11-26", { kind: "SHORT_SHIFT", startMinute: 600, endMinute: 840 })]).working).toBe(true);
  });

  it("the WhatsApp operator's holiday does not affect the agents", () => {
    expect(agentDay("2026-11-26", [], [closure("2026-11-26", { scope: "WHATSAPP" })]).working).toBe(true);
  });

  it("one person's own closure does not stop the whole group", () => {
    expect(agentDay("2026-11-26", [], [closure("2026-11-26", { scope: "USER", userId: "u1", kind: "LEAVE" })]).working).toBe(true);
  });

  it("the group's weekly hours decide when set (Saturday made a day off)", () => {
    const sat = { scope: "AGENTS" as const, userId: null, weekday: 5, isWorking: false, startMinute: 540, endMinute: 1080 };
    expect(agentDay("2026-11-28", [sat], []).working).toBe(false);
    expect(agentDay("2026-11-28", [sat], []).reason).toBe("GROUP_SCHEDULE");
  });

  it("a malformed short shift throws (the scheduled run then fails loudly instead of guessing)", () => {
    expect(() => agentDay("2026-11-26", [], [closure("2026-11-26", { kind: "SHORT_SHIFT" })])).toThrow();
  });
});

describe("the automatic run on a holiday", () => {
  const base = { switchOn: true, minutesNow: 9 * 60, runTime: "08:30", ranToday: false };
  it("skips a holiday and runs on the day after", () => {
    const rows = [closure("2026-11-26")];
    expect(decideScheduledRun({ ...base, workingDay: agentDay("2026-11-26", [], rows).working })).toEqual({ action: "SKIP", reason: "NOT_WORKING_DAY" });
    expect(decideScheduledRun({ ...base, workingDay: agentDay("2026-11-27", [], rows).working })).toEqual({ action: "RUN" });
  });
  it("still skips Sunday with no rows", () => {
    expect(decideScheduledRun({ ...base, workingDay: agentDay("2026-11-29", [], []).working })).toEqual({ action: "SKIP", reason: "NOT_WORKING_DAY" });
  });
});
