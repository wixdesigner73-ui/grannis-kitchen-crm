import { describe, expect, it } from "vitest";
import { resolveDateRange } from "@/lib/date-range";

// "Now" = 00:30 on Saturday 17 Oct 2026 in Karachi, which is still Friday 16 Oct in UTC.
const NOW = new Date("2026-10-16T19:30:00Z");
const iso = (r: { start: Date; end: Date }) => [r.start.toISOString(), r.end.toISOString()];

describe("resolveDateRange (Karachi business days)", () => {
  it("today is the Karachi day, even just after Karachi midnight", () => {
    expect(iso(resolveDateRange("today", undefined, undefined, NOW))).toEqual(["2026-10-16T19:00:00.000Z", "2026-10-17T19:00:00.000Z"]);
  });

  it("yesterday is the previous Karachi day", () => {
    expect(iso(resolveDateRange("yesterday", undefined, undefined, NOW))).toEqual(["2026-10-15T19:00:00.000Z", "2026-10-16T19:00:00.000Z"]);
  });

  it("7d is today and the six days before it", () => {
    expect(iso(resolveDateRange("7d", undefined, undefined, NOW))).toEqual(["2026-10-10T19:00:00.000Z", "2026-10-17T19:00:00.000Z"]);
  });

  it("custom uses both days inclusively", () => {
    expect(iso(resolveDateRange("custom", "2026-10-01", "2026-10-03", NOW))).toEqual(["2026-09-30T19:00:00.000Z", "2026-10-03T19:00:00.000Z"]);
  });

  it("custom with only a start runs to the end of today", () => {
    expect(iso(resolveDateRange("custom", "2026-10-15", undefined, NOW))).toEqual(["2026-10-14T19:00:00.000Z", "2026-10-17T19:00:00.000Z"]);
  });

  it("custom with only an end starts today", () => {
    expect(iso(resolveDateRange("custom", undefined, "2026-10-17", NOW))).toEqual(["2026-10-16T19:00:00.000Z", "2026-10-17T19:00:00.000Z"]);
  });

  it("custom with an end before the start falls back to today", () => {
    expect(iso(resolveDateRange("custom", "2026-10-05", "2026-10-01", NOW))).toEqual(iso(resolveDateRange("today", undefined, undefined, NOW)));
  });

  it.each(["garbage", "2026-02-30", "10/17/2026", "2026-10-17T10:00"])("custom with the invalid date %j falls back to today", (bad) => {
    expect(iso(resolveDateRange("custom", bad, undefined, NOW))).toEqual(iso(resolveDateRange("today", undefined, undefined, NOW)));
    expect(iso(resolveDateRange("custom", undefined, bad, NOW))).toEqual(iso(resolveDateRange("today", undefined, undefined, NOW)));
  });

  it("works across a month end", () => {
    const now = new Date("2026-10-31T10:00:00Z");
    expect(iso(resolveDateRange("yesterday", undefined, undefined, now))).toEqual(["2026-10-29T19:00:00.000Z", "2026-10-30T19:00:00.000Z"]);
  });
});
