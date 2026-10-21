import { describe, expect, it } from "vitest";
import { instantFromKarachi } from "@/lib/time";
import {
  checkDailyWindow,
  checkWeeklyWindow,
  dailyExpectedDay,
  filenameDate,
  missingDays,
  weeklyExpectedWindow,
  weeklyWindowEndingOn,
} from "@/lib/etaps/windows";

const at = (key: string, minute = 600) => instantFromKarachi(key, minute);

describe("filenameDate", () => {
  it("finds the date in the real file names", () => {
    expect(filenameDate("etaps_daily_2026-10-15_SAMPLE.xlsx")).toBe("2026-10-15");
    expect(filenameDate("etaps_status_2026-10-16.xlsx")).toBe("2026-10-16");
  });
  it("is null when there is none or it is not a real date", () => {
    expect(filenameDate("Yesterday Etaps Report Sample.xlsx")).toBeNull();
    expect(filenameDate("etaps_daily_2026-13-45.xlsx")).toBeNull();
  });
});

describe("dailyExpectedDay", () => {
  it("is the Karachi day before the upload", () => {
    expect(dailyExpectedDay(at("2026-10-17", 30))).toBe("2026-10-16");
  });
  it("uses Karachi time, not UTC: 00:30 Karachi on the 17th is still the 16th in UTC", () => {
    expect(dailyExpectedDay(new Date("2026-10-16T19:30:00Z"))).toBe("2026-10-16");
  });
  it("works across a month and year end", () => {
    expect(dailyExpectedDay(at("2027-01-01", 600))).toBe("2026-12-31");
  });
});

describe("checkDailyWindow", () => {
  const day = (d: string, minute = 600) => at(d, minute);
  it("accepts a file whose orders are all on the expected day", () => {
    const r = checkDailyWindow({ orderDates: [day("2026-10-16", 5), day("2026-10-16", 1435)], expectedDay: "2026-10-16" });
    expect(r.status).toBe("OK");
    expect(r.issues).toEqual([]);
    expect(r.daysFound).toEqual(["2026-10-16"]);
  });
  it("00:00 and 23:59 belong to the day", () => {
    const r = checkDailyWindow({ orderDates: [day("2026-10-16", 0), day("2026-10-16", 1439)], expectedDay: "2026-10-16" });
    expect(r.status).toBe("OK");
  });
  it("rejects a file from the wrong day", () => {
    const r = checkDailyWindow({ orderDates: [day("2026-10-15")], expectedDay: "2026-10-16" });
    expect(r.status).toBe("REJECTED");
    expect(r.issues[0].code).toBe("WRONG_DAY");
    expect(r.forceable).toBe(true);
  });
  it("rejects a file with two days, even if one is the expected day", () => {
    const r = checkDailyWindow({ orderDates: [day("2026-10-15"), day("2026-10-16")], expectedDay: "2026-10-16" });
    expect(r.status).toBe("REJECTED");
    expect(r.issues[0].code).toBe("MIXED_DAYS");
  });
  it("one order a minute after midnight breaks a clean file", () => {
    const r = checkDailyWindow({ orderDates: [day("2026-10-16"), day("2026-10-17", 1)], expectedDay: "2026-10-16" });
    expect(r.status).toBe("REJECTED");
  });
  it("an empty file needs a tick", () => {
    const r = checkDailyWindow({ orderDates: [], expectedDay: "2026-10-16" });
    expect(r.status).toBe("NEEDS_CONFIRMATION");
    expect(checkDailyWindow({ orderDates: [], expectedDay: "2026-10-16", confirmedEmpty: true }).status).toBe("OK");
  });
  it("the uploader can pick another day, and the file is checked against that day", () => {
    const orders = [day("2026-10-14")];
    expect(checkDailyWindow({ orderDates: orders, expectedDay: "2026-10-16" }).status).toBe("REJECTED");
    expect(checkDailyWindow({ orderDates: orders, expectedDay: "2026-10-14" }).status).toBe("OK");
  });
  it("a file-name date that differs is only a warning", () => {
    const r = checkDailyWindow({ orderDates: [day("2026-10-16")], expectedDay: "2026-10-16", stampDay: "2026-10-01" });
    expect(r.status).toBe("OK");
    expect(r.issues.map((i) => i.code)).toEqual(["STAMP_DIFFERS"]);
    expect(r.issues[0].severity).toBe("WARNING");
  });
  it("a file-name date equal to the report day or the day after gives no warning", () => {
    for (const stampDay of ["2026-10-16", "2026-10-17"]) {
      expect(checkDailyWindow({ orderDates: [day("2026-10-16")], expectedDay: "2026-10-16", stampDay }).issues).toEqual([]);
    }
  });
  it("a matching file name never rescues a wrong-day file", () => {
    const r = checkDailyWindow({ orderDates: [day("2026-10-15")], expectedDay: "2026-10-16", stampDay: "2026-10-16" });
    expect(r.status).toBe("REJECTED");
  });
  it("reports the actual range", () => {
    const r = checkDailyWindow({ orderDates: [day("2026-10-16", 900), day("2026-10-16", 100)], expectedDay: "2026-10-16" });
    expect(r.actualFrom).toEqual(day("2026-10-16", 100));
    expect(r.actualTo).toEqual(day("2026-10-16", 900));
  });
});

describe("weekly windows", () => {
  it("30 days ending on a given day, 00:00 to the end of that day", () => {
    const w = weeklyWindowEndingOn("2026-10-18");
    expect(w.fromKey).toBe("2026-09-19");
    expect(w.toKey).toBe("2026-10-18");
    expect(w.toExclusive).toEqual(instantFromKarachi("2026-10-19", 0));
  });
  it("a Monday upload ends the window on the Sunday before", () => {
    // 2026-10-19 is a Monday
    expect(weeklyExpectedWindow(at("2026-10-19", 30)).toKey).toBe("2026-10-18");
  });
  it("a Tuesday or Saturday upload still ends on the last Sunday", () => {
    expect(weeklyExpectedWindow(at("2026-10-20")).toKey).toBe("2026-10-18");
    expect(weeklyExpectedWindow(at("2026-10-24")).toKey).toBe("2026-10-18");
  });
  it("a Sunday upload ends the window on the previous Sunday (yesterday is Saturday)", () => {
    expect(weeklyExpectedWindow(at("2026-10-25")).toKey).toBe("2026-10-18");
  });
});

describe("checkWeeklyWindow", () => {
  const window = weeklyWindowEndingOn("2026-10-18");
  const dates = (...keys: string[]) => keys.map((k) => at(k));
  it("accepts orders inside the window", () => {
    const r = checkWeeklyWindow({ orderDates: dates("2026-09-19", "2026-10-01", "2026-10-18"), window });
    expect(r.status).toBe("OK");
    expect(r.issues).toEqual([]);
  });
  it("the last minute of Sunday is inside, the first minute of Monday is not", () => {
    expect(checkWeeklyWindow({ orderDates: [at("2026-10-18", 1439), at("2026-10-01")], window }).status).toBe("OK");
    const r = checkWeeklyWindow({ orderDates: [at("2026-10-19", 0), at("2026-10-01")], window });
    expect(r.status).toBe("REJECTED");
    expect(r.issues[0].code).toBe("AFTER_WINDOW");
    expect(r.forceable).toBe(true);
  });
  it("30 days, not 31: an order on the day before the start is outside", () => {
    const r = checkWeeklyWindow({ orderDates: dates("2026-09-18", "2026-09-19"), window });
    expect(r.status).toBe("OK");
    expect(r.issues.map((i) => i.code)).toContain("BEFORE_WINDOW");
  });
  it("warns about a gap at the start", () => {
    const r = checkWeeklyWindow({ orderDates: dates("2026-09-25", "2026-10-10"), window });
    expect(r.issues.map((i) => i.code)).toContain("GAP_AT_START");
  });
  it("no gap warning within three days of the start", () => {
    const r = checkWeeklyWindow({ orderDates: dates("2026-09-22", "2026-10-10"), window });
    expect(r.issues.map((i) => i.code)).not.toContain("GAP_AT_START");
  });
  it("rejects an empty weekly file", () => {
    const r = checkWeeklyWindow({ orderDates: [], window });
    expect(r.status).toBe("REJECTED");
    expect(r.issues[0].code).toBe("EMPTY_FILE");
    expect(r.forceable).toBe(false);
  });
  it("a file-name date far from the window is only a warning", () => {
    const r = checkWeeklyWindow({ orderDates: dates("2026-10-01"), window, stampDay: "2026-08-01" });
    expect(r.status).toBe("OK");
    expect(r.issues.map((i) => i.code)).toContain("STAMP_DIFFERS");
  });
  it("a file-name date a day after the window end gives no warning", () => {
    expect(checkWeeklyWindow({ orderDates: dates("2026-10-01"), window, stampDay: "2026-10-19" }).issues.map((i) => i.code)).not.toContain("STAMP_DIFFERS");
  });
});

describe("missingDays", () => {
  it("lists the days between two accepted files", () => {
    expect(missingDays("2026-10-12", "2026-10-16")).toEqual(["2026-10-13", "2026-10-14", "2026-10-15"]);
  });
  it("nothing is missing for consecutive days, the same day or no earlier file", () => {
    expect(missingDays("2026-10-15", "2026-10-16")).toEqual([]);
    expect(missingDays("2026-10-16", "2026-10-16")).toEqual([]);
    expect(missingDays(null, "2026-10-16")).toEqual([]);
  });
  it("a file for an older day than the last one misses nothing", () => {
    expect(missingDays("2026-10-16", "2026-10-10")).toEqual([]);
  });
});
