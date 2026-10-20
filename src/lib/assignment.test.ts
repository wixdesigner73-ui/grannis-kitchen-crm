import { describe, expect, it } from "vitest";
import { RECENT_ORDER_GRACE_DAYS, assignmentDayWindow } from "@/lib/assignment";
import { SETTINGS } from "@/lib/settings/registry";

describe("assignmentDayWindow (Karachi business day)", () => {
  it("uses the Karachi day for assignDate even when the server clock is still on the previous UTC day", () => {
    const w = assignmentDayWindow(new Date("2026-10-16T19:30:00Z")); // 00:30 on 17 Oct in Karachi
    expect(w.assignDate.toISOString()).toBe("2026-10-17T00:00:00.000Z");
    expect(w.eligibilityCutoff.toISOString()).toBe("2026-10-17T19:00:00.000Z"); // end of the Karachi 17th
  });

  it("is unchanged during agent hours", () => {
    const w = assignmentDayWindow(new Date("2026-10-17T04:00:00Z")); // 09:00 Karachi
    expect(w.assignDate.toISOString()).toBe("2026-10-17T00:00:00.000Z");
    expect(w.eligibilityCutoff.toISOString()).toBe("2026-10-17T19:00:00.000Z");
  });

  it("the day changes at Karachi midnight", () => {
    expect(assignmentDayWindow(new Date("2026-10-17T18:59:59Z")).assignDate.toISOString()).toBe("2026-10-17T00:00:00.000Z");
    expect(assignmentDayWindow(new Date("2026-10-17T19:00:00Z")).assignDate.toISOString()).toBe("2026-10-18T00:00:00.000Z");
  });

  it("the recent-order cutoff is the start of the Karachi day 14 days earlier", () => {
    expect(RECENT_ORDER_GRACE_DAYS).toBe(14);
    const w = assignmentDayWindow(new Date("2026-10-17T04:00:00Z"));
    expect(w.recentOrderCutoff.toISOString()).toBe("2026-10-02T19:00:00.000Z"); // start of Karachi 3 Oct
  });

  it("uses the recent-order window it is given (the RECENT_ORDER_DAYS setting)", () => {
    const now = new Date("2026-10-17T04:00:00Z");
    expect(assignmentDayWindow(now, 7).recentOrderCutoff.toISOString()).toBe("2026-10-09T19:00:00.000Z"); // start of Karachi 10 Oct
    expect(assignmentDayWindow(now, 0).recentOrderCutoff.toISOString()).toBe("2026-10-16T19:00:00.000Z"); // start of today
  });

  it("the old constant names still equal the registry defaults", () => {
    expect(RECENT_ORDER_GRACE_DAYS).toBe(SETTINGS.RECENT_ORDER_DAYS.default);
  });

  it("works across a month end", () => {
    const w = assignmentDayWindow(new Date("2026-10-31T10:00:00Z"));
    expect(w.assignDate.toISOString()).toBe("2026-10-31T00:00:00.000Z");
    expect(w.eligibilityCutoff.toISOString()).toBe("2026-10-31T19:00:00.000Z");
  });
});
