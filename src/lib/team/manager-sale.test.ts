import { describe, expect, it } from "vitest";
import { checkSaleNote, defaultCreditedAgent, isDuplicateSale } from "@/lib/team/manager-sale";

describe("defaultCreditedAgent", () => {
  it("prefers the last agent who called", () => {
    expect(defaultCreditedAgent({ lastCallAgentId: "a", lastAssignmentAgentId: "b", assignedAgentId: "c" })).toBe("a");
  });
  it("then the agent of the latest assignment", () => {
    expect(defaultCreditedAgent({ lastCallAgentId: null, lastAssignmentAgentId: "b", assignedAgentId: "c" })).toBe("b");
  });
  it("then the assigned agent, else nobody (the manager must choose)", () => {
    expect(defaultCreditedAgent({ assignedAgentId: "c" })).toBe("c");
    expect(defaultCreditedAgent({})).toBeNull();
  });
});

describe("checkSaleNote", () => {
  it("is required, trimmed, and at least 5 characters", () => {
    expect(checkSaleNote(undefined).ok).toBe(false);
    expect(checkSaleNote("   ").ok).toBe(false);
    expect(checkSaleNote("abcd").ok).toBe(false);
    expect(checkSaleNote("  ordered after no answer ")).toEqual({ ok: true, note: "ordered after no answer" });
  });
});

describe("isDuplicateSale", () => {
  const now = new Date("2026-11-05T10:00:00Z");
  const recent = [{ customerId: "c", agentId: "a", amount: 1500, at: new Date(now.getTime() - 30_000) }];
  it("refuses the same sale within two minutes", () => {
    expect(isDuplicateSale(recent, { customerId: "c", agentId: "a", amount: 1500 }, now)).toBe(true);
  });
  it("allows a different customer, agent or amount", () => {
    expect(isDuplicateSale(recent, { customerId: "x", agentId: "a", amount: 1500 }, now)).toBe(false);
    expect(isDuplicateSale(recent, { customerId: "c", agentId: "b", amount: 1500 }, now)).toBe(false);
    expect(isDuplicateSale(recent, { customerId: "c", agentId: "a", amount: 1600 }, now)).toBe(false);
  });
  it("allows the same sale after two minutes", () => {
    expect(isDuplicateSale(recent, { customerId: "c", agentId: "a", amount: 1500 }, new Date(now.getTime() + 120_000))).toBe(false);
  });
});
