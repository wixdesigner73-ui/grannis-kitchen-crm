import { describe, expect, it } from "vitest";
import { instantFromKarachi } from "@/lib/time";
import { alertMinutes, dailyLateness, weeklyLateness } from "@/lib/etaps/lateness";

const at = (key: string, hour: number, minute = 0) => instantFromKarachi(key, hour * 60 + minute);

describe("alertMinutes", () => {
  it("reads HH:mm", () => {
    expect(alertMinutes("07:00")).toBe(420);
    expect(alertMinutes("9:30")).toBe(570);
  });
  it("falls back to 07:00 for nonsense", () => {
    expect(alertMinutes("soon")).toBe(420);
  });
});

describe("dailyLateness", () => {
  it("never loaded", () => {
    expect(dailyLateness(null, at("2026-10-24", 10), "07:00").status).toBe("NEVER_LOADED");
  });
  it("yesterday is loaded: on time", () => {
    const r = dailyLateness("2026-10-23", at("2026-10-24", 10), "07:00");
    expect(r).toMatchObject({ status: "ON_TIME", expected: "2026-10-23", missing: [] });
  });
  it("yesterday is missing but it is before the alert time: due, not late", () => {
    const r = dailyLateness("2026-10-22", at("2026-10-24", 6, 59), "07:00");
    expect(r).toMatchObject({ status: "DUE", missing: ["2026-10-23"] });
  });
  it("yesterday is missing after the alert time: late", () => {
    expect(dailyLateness("2026-10-22", at("2026-10-24", 7, 0), "07:00").status).toBe("LATE");
  });
  it("two days missing is late even in the early morning, and lists both", () => {
    const r = dailyLateness("2026-10-21", at("2026-10-24", 5), "07:00");
    expect(r).toMatchObject({ status: "LATE", missing: ["2026-10-22", "2026-10-23"] });
  });
  it("a day loaded ahead of today counts as on time", () => {
    expect(dailyLateness("2026-10-25", at("2026-10-24", 10), "07:00").status).toBe("ON_TIME");
  });
  it("uses Karachi time: 00:30 Karachi on the 24th is still the 23rd in UTC", () => {
    const now = new Date("2026-10-23T19:30:00Z");
    expect(dailyLateness("2026-10-22", now, "07:00")).toMatchObject({ status: "DUE", expected: "2026-10-23" });
  });
});

describe("weeklyLateness", () => {
  // 2026-10-19 is a Monday: the report for the 30 days up to Sunday 2026-10-18 is due that morning
  it("never loaded", () => {
    expect(weeklyLateness(null, at("2026-10-19", 10), "07:00").status).toBe("NEVER_LOADED");
  });
  it("the latest week is loaded: on time", () => {
    expect(weeklyLateness("2026-10-18", at("2026-10-20", 10), "07:00")).toMatchObject({ status: "ON_TIME", expected: "2026-10-18" });
  });
  it("Monday before the alert time: due", () => {
    expect(weeklyLateness("2026-10-11", at("2026-10-19", 6), "07:00").status).toBe("DUE");
  });
  it("Monday after the alert time, still missing: late", () => {
    expect(weeklyLateness("2026-10-11", at("2026-10-19", 8), "07:00").status).toBe("LATE");
  });
  it("Wednesday, still missing: late", () => {
    expect(weeklyLateness("2026-10-11", at("2026-10-21", 8), "07:00").status).toBe("LATE");
  });
});
