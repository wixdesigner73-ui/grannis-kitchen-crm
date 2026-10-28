import { describe, expect, it } from "vitest";
import { canMakeFileOn, minutesToTime, scheduleKeyFor, timeToMinutes, toCalendarData } from "@/lib/whatsapp/calendar-data";

describe("operator calendar", () => {
  it("with no rows the default applies: Sunday included", () => {
    const data = toCalendarData([], []);
    expect(canMakeFileOn("2026-10-25", data)).toMatchObject({ ok: true }); // a Sunday
    expect(canMakeFileOn("2026-10-26", data)).toMatchObject({ ok: true, startMinute: 540, endMinute: 1080 });
  });
  it("a holiday blocks the file", () => {
    const data = toCalendarData([], [{ scope: "WHATSAPP", userId: null, date: new Date("2026-10-28T00:00:00Z"), kind: "HOLIDAY", startMinute: null, endMinute: null, label: "x" }]);
    expect(canMakeFileOn("2026-10-28", data).ok).toBe(false);
    expect(canMakeFileOn("2026-10-29", data).ok).toBe(true);
  });
  it("a weekly day off blocks the file", () => {
    const data = toCalendarData([{ scope: "WHATSAPP", userId: null, weekday: 6, isWorking: false, startMinute: 0, endMinute: 0 }], []);
    expect(canMakeFileOn("2026-10-25", data).ok).toBe(false); // Sunday
    expect(canMakeFileOn("2026-10-24", data).ok).toBe(true);
  });
  it("the agents' holiday does not stop the WhatsApp file", () => {
    const data = toCalendarData([], [{ scope: "AGENTS", userId: null, date: new Date("2026-10-28T00:00:00Z"), kind: "HOLIDAY", startMinute: null, endMinute: null, label: null }]);
    expect(canMakeFileOn("2026-10-28", data).ok).toBe(true);
  });
  it("times", () => {
    expect(timeToMinutes("09:00")).toBe(540);
    expect(timeToMinutes("24:00")).toBe(1440);
    expect(timeToMinutes("25:00")).toBeNull();
    expect(timeToMinutes("9am")).toBeNull();
    expect(minutesToTime(1080)).toBe("18:00");
    expect(scheduleKeyFor("WHATSAPP", null, 6)).toBe("WHATSAPP:-:6");
  });
});
