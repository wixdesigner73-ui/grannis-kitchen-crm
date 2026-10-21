import { describe, expect, it } from "vitest";
import { formatKarachi } from "@/lib/time";
import { isEmptyCell, parseEtapsDate } from "@/lib/etaps/dates";

const ok = (value: unknown) => {
  const r = parseEtapsDate(value);
  if (r.kind !== "ok") throw new Error(`expected ok, got ${JSON.stringify(r)}`);
  return formatKarachi(r.date);
};

describe("parseEtapsDate: month first", () => {
  it("reads MM/DD/YYYY HH:mm as Karachi time", () => {
    expect(ok("10/16/2026 14:35")).toBe("2026-10-16 14:35");
  });
  it("10/12/2026 is 12 October, not 10 December", () => {
    expect(ok("10/12/2026 09:00")).toBe("2026-10-12 09:00");
  });
  it("stores the right instant (Karachi is UTC+5)", () => {
    const r = parseEtapsDate("10/16/2026 14:35");
    expect(r.kind === "ok" && r.date.toISOString()).toBe("2026-10-16T09:35:00.000Z");
  });
  it("accepts single-digit day and hour", () => {
    expect(ok("1/5/2026 7:05")).toBe("2026-01-05 07:05");
  });
  it("accepts midnight and 23:59", () => {
    expect(ok("10/16/2026 00:00")).toBe("2026-10-16 00:00");
    expect(ok("10/16/2026 23:59")).toBe("2026-10-16 23:59");
  });
  it("trims spaces around the text", () => {
    expect(ok("  10/16/2026 14:35 ")).toBe("2026-10-16 14:35");
  });
  it("accepts a leap day only in a leap year", () => {
    expect(ok("02/29/2028 10:00")).toBe("2028-02-29 10:00");
    expect(parseEtapsDate("02/29/2026 10:00")).toMatchObject({ kind: "bad", reason: "INVALID_DATE" });
  });
});

describe("parseEtapsDate: never guesses", () => {
  it("a first number above 12 means day-first and is refused", () => {
    expect(parseEtapsDate("16/10/2026 14:35")).toMatchObject({ kind: "bad", reason: "DD_MM" });
    expect(parseEtapsDate("13/01/2026 08:00")).toMatchObject({ kind: "bad", reason: "DD_MM" });
  });
  it("a second number above 12 is a valid month-first date (day 13+)", () => {
    expect(ok("10/13/2026 08:00")).toBe("2026-10-13 08:00");
  });
  it("refuses other formats", () => {
    for (const text of ["2026-10-16 14:35", "10-16-2026 14:35", "10/16/26 14:35", "10/16/2026", "10/16/2026 14:35:10", "Oct 16 2026", "10/16/2026 2:35 PM"]) {
      expect(parseEtapsDate(text)).toMatchObject({ kind: "bad", reason: "FORMAT" });
    }
  });
  it("refuses impossible dates and times", () => {
    expect(parseEtapsDate("02/30/2026 10:00")).toMatchObject({ kind: "bad", reason: "INVALID_DATE" });
    expect(parseEtapsDate("04/31/2026 10:00")).toMatchObject({ kind: "bad", reason: "INVALID_DATE" });
    expect(parseEtapsDate("10/16/2026 24:00")).toMatchObject({ kind: "bad", reason: "INVALID_DATE" });
    expect(parseEtapsDate("10/16/2026 12:60")).toMatchObject({ kind: "bad", reason: "INVALID_DATE" });
    expect(parseEtapsDate("00/10/2026 12:00")).toMatchObject({ kind: "bad", reason: "INVALID_DATE" });
  });
  it("refuses a bare number (an Excel serial)", () => {
    expect(parseEtapsDate(46311.5)).toMatchObject({ kind: "bad", reason: "NOT_TEXT" });
  });
});

describe("parseEtapsDate: empty cells", () => {
  it.each([[null], [undefined], [""], ["   "], ["-"], [" - "]])("%j is empty", (value) => {
    expect(parseEtapsDate(value)).toEqual({ kind: "empty" });
    expect(isEmptyCell(value)).toBe(true);
  });
  it("a date is not empty", () => {
    expect(isEmptyCell("10/16/2026 14:35")).toBe(false);
    expect(isEmptyCell(0)).toBe(false);
  });
});

describe("parseEtapsDate: real Excel date cells", () => {
  it("reads the wall-clock fields of the Date as Karachi time", () => {
    expect(ok(new Date(Date.UTC(2026, 9, 16, 14, 35)))).toBe("2026-10-16 14:35");
  });
  it("an invalid Date object is refused", () => {
    expect(parseEtapsDate(new Date("nonsense"))).toMatchObject({ kind: "bad", reason: "INVALID_DATE" });
  });
});
