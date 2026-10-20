import { describe, expect, it } from "vitest";
import {
  CalendarError,
  DEFAULT_SCHEDULES,
  addWorkingDays,
  dutyFor,
  isWithinDuty,
  isWorkingDay,
  lastWorkingHour,
  nextWorkingDayOnOrAfter,
  nextWorkingTime,
  workingDaysBetween,
  type CalendarData,
  type Closure,
  type DutyRule,
  type Who,
} from "@/lib/calendar";

// Reference week (Karachi): Fri 2026-10-16, Sat 17, Sun 18, Mon 19, Tue 20, Wed 21 ...
const AGENTS: Who = { scope: "AGENTS" };
const OPERATOR: Who = { scope: "WHATSAPP" };
const ALI: Who = { scope: "AGENTS", userId: "ali" };
const NONE: CalendarData = { schedules: [], closures: [] };

const closure = (c: Partial<Closure> & Pick<Closure, "dateKey" | "kind" | "scope">): Closure => ({ userId: null, ...c });
const data = (closures: Closure[], schedules: DutyRule[] = []): CalendarData => ({ schedules, closures });
const at = (iso: string) => new Date(iso);

describe("default schedules", () => {
  it("agents work Monday to Saturday 09:00 to 18:00 and not on Sunday", () => {
    for (const day of ["2026-10-19", "2026-10-20", "2026-10-21", "2026-10-22", "2026-10-23", "2026-10-17"]) {
      expect(dutyFor(AGENTS, day, NONE)).toMatchObject({ working: true, startMinute: 540, endMinute: 1080, reason: "DEFAULT_SCHEDULE" });
    }
    expect(isWorkingDay(AGENTS, "2026-10-18", NONE)).toBe(false);
  });

  it("the WhatsApp operator works every day including Sunday", () => {
    expect(isWorkingDay(OPERATOR, "2026-10-18", NONE)).toBe(true);
    expect(isWorkingDay(OPERATOR, "2026-10-19", NONE)).toBe(true);
    expect(DEFAULT_SCHEDULES.WHATSAPP.every((r) => r.isWorking)).toBe(true);
  });

  it("rejects an invalid date key", () => {
    expect(() => isWorkingDay(AGENTS, "2026-02-30", NONE)).toThrow();
  });
});

describe("holidays", () => {
  const holiday = closure({ scope: "AGENTS", dateKey: "2026-11-09", kind: "HOLIDAY", label: "Test holiday" }); // a Monday

  it("a holiday is not a working day for the group it belongs to", () => {
    expect(dutyFor(AGENTS, "2026-11-09", data([holiday]))).toMatchObject({ working: false, reason: "GROUP_HOLIDAY" });
  });

  it("an agents' holiday does not close the WhatsApp operator", () => {
    expect(isWorkingDay(OPERATOR, "2026-11-09", data([holiday]))).toBe(true);
  });

  it("adding working days skips a holiday and a weekend", () => {
    // Fri 6 Nov + 1 -> Sat 7 Nov; Sat 7 + 1 -> Sun is off, Mon 9 is a holiday -> Tue 10 Nov
    expect(addWorkingDays("2026-11-06", 1, AGENTS, data([holiday]))).toBe("2026-11-07");
    expect(addWorkingDays("2026-11-07", 1, AGENTS, data([holiday]))).toBe("2026-11-10");
    expect(addWorkingDays("2026-11-06", 2, AGENTS, data([holiday]))).toBe("2026-11-10");
  });

  it("two holidays in a row", () => {
    const two = data([holiday, closure({ scope: "AGENTS", dateKey: "2026-11-10", kind: "HOLIDAY" })]);
    expect(addWorkingDays("2026-11-07", 1, AGENTS, two)).toBe("2026-11-11");
  });

  it("a holiday on a Sunday changes nothing for agents", () => {
    const sunday = data([closure({ scope: "AGENTS", dateKey: "2026-10-18", kind: "HOLIDAY" })]);
    expect(addWorkingDays("2026-10-17", 1, AGENTS, sunday)).toBe("2026-10-19");
  });
});

describe("per-person overrides", () => {
  const leave = closure({ scope: "USER", userId: "ali", dateKey: "2026-10-20", kind: "LEAVE" });

  it("leave closes one person only", () => {
    const d = data([leave]);
    expect(dutyFor(ALI, "2026-10-20", d)).toMatchObject({ working: false, reason: "USER_OFF" });
    expect(isWorkingDay({ scope: "AGENTS", userId: "sara" }, "2026-10-20", d)).toBe(true);
    expect(isWorkingDay(AGENTS, "2026-10-20", d)).toBe(true);
  });

  it("a day off rolls the person's own working days forward", () => {
    const d = data([leave]);
    expect(addWorkingDays("2026-10-19", 1, ALI, d)).toBe("2026-10-21");
    expect(addWorkingDays("2026-10-19", 1, { scope: "AGENTS", userId: "sara" }, d)).toBe("2026-10-20");
  });

  it("a short shift gives the person their own hours that day", () => {
    const d = data([closure({ scope: "USER", userId: "ali", dateKey: "2026-10-21", kind: "SHORT_SHIFT", startMinute: 600, endMinute: 840 })]);
    expect(dutyFor(ALI, "2026-10-21", d)).toMatchObject({ working: true, startMinute: 600, endMinute: 840, reason: "USER_SHORT_SHIFT" });
    expect(isWithinDuty(at("2026-10-21T04:30:00Z"), ALI, d)).toBe(false); // 09:30 Karachi, before 10:00
    expect(isWithinDuty(at("2026-10-21T05:30:00Z"), ALI, d)).toBe(true); // 10:30
    expect(isWithinDuty(at("2026-10-21T09:30:00Z"), ALI, d)).toBe(false); // 14:30, after 14:00
  });

  it("a person's own leave beats a group holiday and a person's short shift beats a holiday", () => {
    const holiday = closure({ scope: "AGENTS", dateKey: "2026-11-09", kind: "HOLIDAY" });
    const shift = closure({ scope: "USER", userId: "ali", dateKey: "2026-11-09", kind: "SHORT_SHIFT", startMinute: 600, endMinute: 780 });
    expect(isWorkingDay(ALI, "2026-11-09", data([holiday, shift]))).toBe(true);
  });

  it("an off closure beats a short shift on the same level", () => {
    const d = data([
      closure({ scope: "USER", userId: "ali", dateKey: "2026-10-21", kind: "SHORT_SHIFT", startMinute: 600, endMinute: 780 }),
      closure({ scope: "USER", userId: "ali", dateKey: "2026-10-21", kind: "DAY_OFF" }),
    ]);
    expect(isWorkingDay(ALI, "2026-10-21", d)).toBe(false);
  });

  it("a person's own weekly schedule beats the group's", () => {
    const own: DutyRule = { scope: "USER", userId: "ali", weekday: 2, isWorking: false, startMinute: 0, endMinute: 0 }; // Wednesday off
    expect(isWorkingDay(ALI, "2026-10-21", data([], [own]))).toBe(false);
    expect(dutyFor(ALI, "2026-10-21", data([], [own])).reason).toBe("USER_SCHEDULE");
    expect(isWorkingDay(AGENTS, "2026-10-21", data([], [own]))).toBe(true);
  });

  it("a group schedule from settings beats the built-in default", () => {
    const sundayOn: DutyRule = { scope: "AGENTS", weekday: 6, isWorking: true, startMinute: 600, endMinute: 900 };
    expect(dutyFor(AGENTS, "2026-10-18", data([], [sundayOn]))).toMatchObject({ working: true, startMinute: 600, endMinute: 900, reason: "GROUP_SCHEDULE" });
  });
});

describe("the WhatsApp operator on Sunday and on a day off", () => {
  it("works on Sunday when agents do not", () => {
    expect(isWorkingDay(OPERATOR, "2026-10-18", NONE)).toBe(true);
    expect(isWorkingDay(AGENTS, "2026-10-18", NONE)).toBe(false);
  });

  it("a day off rolls to the next working day", () => {
    const off = data([closure({ scope: "USER", userId: "wa1", dateKey: "2026-10-18", kind: "DAY_OFF" })]);
    const wa1: Who = { scope: "WHATSAPP", userId: "wa1" };
    expect(isWorkingDay(wa1, "2026-10-18", off)).toBe(false);
    expect(nextWorkingDayOnOrAfter("2026-10-18", wa1, off)).toBe("2026-10-19");
    expect(addWorkingDays("2026-10-17", 1, wa1, off)).toBe("2026-10-19");
  });

  it("a WhatsApp group holiday closes only the operator", () => {
    const d = data([closure({ scope: "WHATSAPP", dateKey: "2026-10-19", kind: "HOLIDAY" })]);
    expect(isWorkingDay(OPERATOR, "2026-10-19", d)).toBe(false);
    expect(isWorkingDay(AGENTS, "2026-10-19", d)).toBe(true);
  });
});

describe("addWorkingDays", () => {
  it("n = 0 returns the same day if it works, otherwise the next working day", () => {
    expect(addWorkingDays("2026-10-19", 0, AGENTS, NONE)).toBe("2026-10-19");
    expect(addWorkingDays("2026-10-18", 0, AGENTS, NONE)).toBe("2026-10-19");
  });

  it("counts working days after the start day", () => {
    expect(addWorkingDays("2026-10-19", 1, AGENTS, NONE)).toBe("2026-10-20");
    expect(addWorkingDays("2026-10-17", 1, AGENTS, NONE)).toBe("2026-10-19"); // Sat -> Mon, Sunday skipped
    expect(addWorkingDays("2026-10-16", 2, AGENTS, NONE)).toBe("2026-10-19"); // Fri +2: Sat, Mon
    expect(addWorkingDays("2026-10-19", 6, AGENTS, NONE)).toBe("2026-10-26"); // 6 working days = Mon..Sat then Mon
    expect(addWorkingDays("2026-10-19", 18, AGENTS, NONE)).toBe("2026-11-09"); // exactly 3 weeks of 6 working days
    expect(addWorkingDays("2026-10-19", 20, AGENTS, NONE)).toBe("2026-11-11");
  });

  it("works across month end and leap day", () => {
    expect(addWorkingDays("2026-10-31", 1, AGENTS, NONE)).toBe("2026-11-02"); // Sat -> Mon
    expect(addWorkingDays("2028-02-28", 1, AGENTS, NONE)).toBe("2028-02-29"); // Mon -> Tue (leap day)
    expect(addWorkingDays("2028-02-29", 1, AGENTS, NONE)).toBe("2028-03-01");
  });

  it("rejects negative or fractional counts", () => {
    expect(() => addWorkingDays("2026-10-19", -1, AGENTS, NONE)).toThrow(CalendarError);
    expect(() => addWorkingDays("2026-10-19", 1.5, AGENTS, NONE)).toThrow(CalendarError);
  });

  it("fails clearly if there is no working day at all", () => {
    const allOff: DutyRule[] = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ scope: "AGENTS", weekday, isWorking: false, startMinute: 0, endMinute: 0 }));
    expect(() => addWorkingDays("2026-10-19", 1, AGENTS, data([], allOff))).toThrow(CalendarError);
  });
});

describe("workingDaysBetween", () => {
  it("counts working days after the first day up to and including the last", () => {
    expect(workingDaysBetween("2026-10-17", "2026-10-24", AGENTS, NONE)).toBe(6); // Sun off
    expect(workingDaysBetween("2026-10-19", "2026-10-20", AGENTS, NONE)).toBe(1);
    expect(workingDaysBetween("2026-10-17", "2026-10-18", AGENTS, NONE)).toBe(0);
    expect(workingDaysBetween("2026-10-17", "2026-10-18", OPERATOR, NONE)).toBe(1);
  });

  it("is zero when the end is not after the start", () => {
    expect(workingDaysBetween("2026-10-20", "2026-10-20", AGENTS, NONE)).toBe(0);
    expect(workingDaysBetween("2026-10-20", "2026-10-19", AGENTS, NONE)).toBe(0);
  });

  it("does not count holidays", () => {
    const d = data([closure({ scope: "AGENTS", dateKey: "2026-10-20", kind: "HOLIDAY" })]);
    expect(workingDaysBetween("2026-10-19", "2026-10-22", AGENTS, d)).toBe(2);
  });
});

describe("isWithinDuty and the Karachi midnight boundary", () => {
  it("is true from opening up to, not including, closing", () => {
    expect(isWithinDuty(at("2026-10-19T03:59:00Z"), AGENTS, NONE)).toBe(false); // 08:59
    expect(isWithinDuty(at("2026-10-19T04:00:00Z"), AGENTS, NONE)).toBe(true); // 09:00
    expect(isWithinDuty(at("2026-10-19T12:59:00Z"), AGENTS, NONE)).toBe(true); // 17:59
    expect(isWithinDuty(at("2026-10-19T13:00:00Z"), AGENTS, NONE)).toBe(false); // 18:00
  });

  it("uses the Karachi day, not the UTC day", () => {
    // 00:30 Monday in Karachi is still Sunday in UTC
    expect(isWithinDuty(at("2026-10-18T19:30:00Z"), AGENTS, NONE)).toBe(false);
    // 23:30 Sunday in Karachi is already Sunday in UTC; the operator works Sundays but is closed at night
    expect(isWithinDuty(at("2026-10-18T18:30:00Z"), OPERATOR, NONE)).toBe(false);
    // 10:00 Sunday Karachi: operator on duty, agents not
    expect(isWithinDuty(at("2026-10-18T05:00:00Z"), OPERATOR, NONE)).toBe(true);
    expect(isWithinDuty(at("2026-10-18T05:00:00Z"), AGENTS, NONE)).toBe(false);
  });
});

describe("nextWorkingTime (a callback moved to the next working time)", () => {
  it("leaves a time inside duty hours alone", () => {
    const t = at("2026-10-19T06:00:00Z"); // Monday 11:00
    expect(nextWorkingTime(t, AGENTS, NONE)).toEqual({ instant: t, moved: false });
  });

  it("moves a time before opening to opening the same day", () => {
    const r = nextWorkingTime(at("2026-10-19T02:00:00Z"), AGENTS, NONE); // Monday 07:00
    expect(r.moved).toBe(true);
    expect(r.instant.toISOString()).toBe("2026-10-19T04:00:00.000Z"); // 09:00
  });

  it("moves a time after closing to the next working day's opening", () => {
    const r = nextWorkingTime(at("2026-10-19T14:00:00Z"), AGENTS, NONE); // Monday 19:00
    expect(r.moved).toBe(true);
    expect(r.instant.toISOString()).toBe("2026-10-20T04:00:00.000Z"); // Tuesday 09:00
  });

  it("moves Saturday evening past Sunday to Monday morning", () => {
    const r = nextWorkingTime(at("2026-10-17T14:00:00Z"), AGENTS, NONE); // Saturday 19:00
    expect(r.instant.toISOString()).toBe("2026-10-19T04:00:00.000Z");
  });

  it("moves a Sunday time for agents to Monday opening, but not for the operator", () => {
    const sundayNoon = at("2026-10-18T07:00:00Z"); // 12:00
    expect(nextWorkingTime(sundayNoon, AGENTS, NONE).instant.toISOString()).toBe("2026-10-19T04:00:00.000Z");
    expect(nextWorkingTime(sundayNoon, OPERATOR, NONE)).toEqual({ instant: sundayNoon, moved: false });
  });

  it("uses a short shift's own opening time", () => {
    const d = data([closure({ scope: "USER", userId: "ali", dateKey: "2026-10-20", kind: "SHORT_SHIFT", startMinute: 660, endMinute: 780 })]);
    const r = nextWorkingTime(at("2026-10-19T14:00:00Z"), ALI, d); // Monday evening -> Tuesday short shift
    expect(r.instant.toISOString()).toBe("2026-10-20T06:00:00.000Z"); // 11:00 Karachi
  });
});

describe("lastWorkingHour", () => {
  it("is the final hour of the duty day", () => {
    expect(lastWorkingHour("2026-10-19", AGENTS, NONE)).toEqual({ startMinute: 1020, endMinute: 1080 });
  });
  it("is null on a day off", () => {
    expect(lastWorkingHour("2026-10-18", AGENTS, NONE)).toBeNull();
  });
  it("never starts before opening on a very short shift", () => {
    const d = data([closure({ scope: "USER", userId: "ali", dateKey: "2026-10-20", kind: "SHORT_SHIFT", startMinute: 600, endMinute: 630 })]);
    expect(lastWorkingHour("2026-10-20", ALI, d)).toEqual({ startMinute: 600, endMinute: 630 });
  });
});

describe("invalid data is reported, not guessed", () => {
  it("rejects a schedule whose end is not after its start", () => {
    const bad: DutyRule = { scope: "AGENTS", weekday: 0, isWorking: true, startMinute: 600, endMinute: 600 };
    expect(() => dutyFor(AGENTS, "2026-10-19", data([], [bad]))).toThrow(CalendarError);
  });
  it("rejects a short shift without times", () => {
    const bad = closure({ scope: "USER", userId: "ali", dateKey: "2026-10-19", kind: "SHORT_SHIFT" });
    expect(() => dutyFor(ALI, "2026-10-19", data([bad]))).toThrow(CalendarError);
  });
});
