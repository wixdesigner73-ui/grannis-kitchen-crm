import { describe, expect, it } from "vitest";
import { formatUsed, usedOfAssigned } from "@/lib/team/agent-day";

const rows = (...ids: string[]) => ids.map((customerId) => ({ customerId }));

describe("used of assigned", () => {
  it("counts only assigned numbers the agent called", () => {
    expect(usedOfAssigned(rows("a", "b", "c", "d"), new Set(["a", "c"]))).toEqual({ assigned: 4, used: 2 });
  });
  it("a call to a number that was not assigned does not count", () => {
    expect(usedOfAssigned(rows("a", "b"), new Set(["a", "zzz"]))).toEqual({ assigned: 2, used: 1 });
  });
  it("a number called by someone else stays assigned but unused", () => {
    expect(usedOfAssigned(rows("a", "b"), new Set())).toEqual({ assigned: 2, used: 0 });
  });
  it("a customer who appears twice (carried and new) is counted once", () => {
    expect(usedOfAssigned(rows("a", "a", "b"), new Set(["a"]))).toEqual({ assigned: 2, used: 1 });
  });
  it("calling the same number twice still uses one", () => {
    expect(usedOfAssigned(rows("a"), new Set(["a"]))).toEqual({ assigned: 1, used: 1 });
  });
  it("is empty for an agent with nothing assigned", () => {
    expect(usedOfAssigned([], new Set(["a"]))).toEqual({ assigned: 0, used: 0 });
  });
  it("formats as used / assigned", () => {
    expect(formatUsed({ assigned: 100, used: 90 })).toBe("90 / 100");
  });
});
