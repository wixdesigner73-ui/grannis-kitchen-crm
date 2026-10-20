import { describe, expect, it } from "vitest";
import {
  TimeError,
  addCalendarDays,
  compareDateKeys,
  dateKeyToDbDate,
  dateKeyWeekday,
  daysBetweenDateKeys,
  dbDateToDateKey,
  formatKarachi,
  instantFromKarachi,
  isValidDateKey,
  karachiDateKey,
  karachiDayRange,
  karachiDayRangeOf,
  karachiParts,
  karachiWeekday,
  minutesSinceMidnightKarachi,
  parseDateKey,
  parseKarachiLocalDateTime,
  startOfKarachiDay,
  todayDateKey,
  todayDbDate,
} from "@/lib/time";

const utc = (text: string) => new Date(text);

describe("date keys", () => {
  it("accepts real dates and rejects everything else", () => {
    expect(isValidDateKey("2026-10-17")).toBe(true);
    expect(isValidDateKey("2028-02-29")).toBe(true);
    expect(isValidDateKey("2027-02-29")).toBe(false);
    expect(isValidDateKey("2026-13-01")).toBe(false);
    expect(isValidDateKey("2026-10-32")).toBe(false);
    expect(isValidDateKey("10/17/2026")).toBe(false);
    expect(isValidDateKey("2026-1-7")).toBe(false);
    expect(isValidDateKey("")).toBe(false);
    expect(isValidDateKey(undefined)).toBe(false);
    expect(() => parseDateKey("nonsense")).toThrow(TimeError);
  });

  it("adds calendar days across month ends, year ends and leap days", () => {
    expect(addCalendarDays("2026-10-31", 1)).toBe("2026-11-01");
    expect(addCalendarDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addCalendarDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addCalendarDays("2028-02-29", 1)).toBe("2028-03-01");
    expect(addCalendarDays("2027-02-28", 1)).toBe("2027-03-01");
    expect(addCalendarDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(addCalendarDays("2026-10-17", 0)).toBe("2026-10-17");
    expect(addCalendarDays("2026-10-17", 30)).toBe("2026-11-16");
  });

  it("gives the weekday with Monday = 0", () => {
    expect(dateKeyWeekday("2026-10-19")).toBe(0); // Monday
    expect(dateKeyWeekday("2026-10-17")).toBe(5); // Saturday
    expect(dateKeyWeekday("2026-10-18")).toBe(6); // Sunday
    expect(dateKeyWeekday("2028-02-29")).toBe(1); // Tuesday (leap day)
    expect(dateKeyWeekday("2026-12-31")).toBe(3); // Thursday
  });

  it("counts days between keys", () => {
    expect(daysBetweenDateKeys("2026-10-17", "2026-10-24")).toBe(7);
    expect(daysBetweenDateKeys("2026-10-24", "2026-10-17")).toBe(-7);
    expect(daysBetweenDateKeys("2028-02-28", "2028-03-01")).toBe(2);
    expect(daysBetweenDateKeys("2026-10-17", "2026-10-17")).toBe(0);
  });

  it("compares keys", () => {
    expect(compareDateKeys("2026-10-17", "2026-10-18")).toBe(-1);
    expect(compareDateKeys("2026-10-18", "2026-10-17")).toBe(1);
    expect(compareDateKeys("2026-10-17", "2026-10-17")).toBe(0);
    expect(() => compareDateKeys("x", "2026-10-17")).toThrow(TimeError);
  });
});

describe("Karachi calendar versus UTC (the case that was wrong)", () => {
  it("00:30 Karachi on the 17th is still the 16th in UTC, but the 17th for the business", () => {
    const instant = utc("2026-10-16T19:30:00Z"); // 00:30 on 17 Oct in Karachi
    expect(instant.getUTCDate()).toBe(16);
    expect(karachiDateKey(instant)).toBe("2026-10-17");
    expect(karachiWeekday(instant)).toBe(5);
    expect(minutesSinceMidnightKarachi(instant)).toBe(30);
    expect(formatKarachi(instant)).toBe("2026-10-17 00:30");
  });

  it("04:59 Karachi and 05:01 Karachi are the same business day", () => {
    expect(karachiDateKey(utc("2026-10-16T23:59:00Z"))).toBe("2026-10-17"); // 04:59
    expect(karachiDateKey(utc("2026-10-17T00:01:00Z"))).toBe("2026-10-17"); // 05:01
  });

  it("the day changes exactly at Karachi midnight", () => {
    expect(karachiDateKey(utc("2026-10-17T18:59:59Z"))).toBe("2026-10-17"); // 23:59:59
    expect(karachiDateKey(utc("2026-10-17T19:00:00Z"))).toBe("2026-10-18"); // 00:00:00
  });

  it("reads all parts", () => {
    expect(karachiParts(utc("2026-12-31T20:15:30Z"))).toEqual({ year: 2027, month: 1, day: 1, hour: 1, minute: 15, second: 30 });
  });

  it("rejects an invalid instant", () => {
    expect(() => karachiDateKey(new Date("nope"))).toThrow(TimeError);
  });
});

describe("start and end of a Karachi day", () => {
  it("starts at 19:00 UTC the evening before", () => {
    expect(startOfKarachiDay("2026-10-17").toISOString()).toBe("2026-10-16T19:00:00.000Z");
  });

  it("a day range is 24 hours and half-open", () => {
    const { start, end } = karachiDayRange("2026-10-17");
    expect(start.toISOString()).toBe("2026-10-16T19:00:00.000Z");
    expect(end.toISOString()).toBe("2026-10-17T19:00:00.000Z");
    expect(end.getTime() - start.getTime()).toBe(24 * 3600 * 1000);
  });

  it("works across a month end and a leap day", () => {
    expect(karachiDayRange("2026-10-31").end.toISOString()).toBe("2026-10-31T19:00:00.000Z");
    expect(karachiDayRange("2028-02-29").start.toISOString()).toBe("2028-02-28T19:00:00.000Z");
  });

  it("range of an instant uses its Karachi day", () => {
    const { start, end } = karachiDayRangeOf(utc("2026-10-16T19:30:00Z"));
    expect(start.toISOString()).toBe("2026-10-16T19:00:00.000Z");
    expect(end.toISOString()).toBe("2026-10-17T19:00:00.000Z");
  });

  it("builds an instant from a Karachi clock time", () => {
    expect(instantFromKarachi("2026-10-19", 9 * 60).toISOString()).toBe("2026-10-19T04:00:00.000Z");
    expect(instantFromKarachi("2026-10-19", 18 * 60).toISOString()).toBe("2026-10-19T13:00:00.000Z");
    expect(instantFromKarachi("2026-10-19", 0).toISOString()).toBe("2026-10-18T19:00:00.000Z");
    expect(() => instantFromKarachi("2026-10-19", -1)).toThrow(TimeError);
    expect(() => instantFromKarachi("2026-10-19", 1441)).toThrow(TimeError);
  });
});

describe("@db.Date conversion", () => {
  it("round-trips a key through a UTC-midnight date", () => {
    const date = dateKeyToDbDate("2026-10-17");
    expect(date.toISOString()).toBe("2026-10-17T00:00:00.000Z");
    expect(dbDateToDateKey(date)).toBe("2026-10-17");
  });

  it("todayDbDate follows Karachi, not the server's zone", () => {
    expect(todayDbDate(utc("2026-10-16T19:30:00Z")).toISOString()).toBe("2026-10-17T00:00:00.000Z");
    expect(todayDbDate(utc("2026-10-17T13:00:00Z")).toISOString()).toBe("2026-10-17T00:00:00.000Z");
    expect(todayDbDate(utc("2026-10-17T19:00:00Z")).toISOString()).toBe("2026-10-18T00:00:00.000Z");
    expect(todayDateKey(utc("2026-10-16T23:59:59Z"))).toBe("2026-10-17");
  });

  it("rejects an invalid database date", () => {
    expect(() => dbDateToDateKey(new Date("nope"))).toThrow(TimeError);
  });
});

describe("parseKarachiLocalDateTime (what a datetime-local input sends)", () => {
  it("reads the text as Karachi time", () => {
    expect(parseKarachiLocalDateTime("2026-10-17T15:00")?.toISOString()).toBe("2026-10-17T10:00:00.000Z");
    expect(parseKarachiLocalDateTime("2026-10-17 00:30")?.toISOString()).toBe("2026-10-16T19:30:00.000Z");
    expect(parseKarachiLocalDateTime(" 2026-10-17T15:00:00 ")?.toISOString()).toBe("2026-10-17T10:00:00.000Z");
  });

  it.each(["", "2026-10-17", "2026-10-17T25:00", "2026-10-17T10:60", "2026-02-30T10:00", "yesterday", "17/10/2026 15:00"])(
    "returns null for %j",
    (text) => {
      expect(parseKarachiLocalDateTime(text)).toBeNull();
    }
  );
});
