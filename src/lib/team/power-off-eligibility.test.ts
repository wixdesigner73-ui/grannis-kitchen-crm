import { describe, expect, it } from "vitest";
import { evaluateEligibility } from "@/lib/eligibility/evaluate";
import type { EligibilityConfig, EligibilityInput } from "@/lib/eligibility/types";
import { instantFromKarachi } from "@/lib/time";

// A Power Off call counts as no answer for "recently called", also for calls logged while the rules were OFF (no stored result).
const NOW = instantFromKarachi("2026-11-30", 11 * 60);
const config: EligibilityConfig = { recentOrderDays: 14, recentlyCalledDays: 3, finalStatusBufferDays: 17, firstReorderDays: 30, pendingSalesMode: false };
const withCall = (outcomeKey: string): EligibilityInput => ({
  customer: { id: "c1", name: "Ayesha Khan", phoneStatus: "VALID", phoneE164: "+923001234567", isTestPhone: false, controlGroup: false },
  stopEntries: [],
  pendingSales: [],
  orders: [],
  calls: [{ at: new Date(NOW.getTime() - 3_600_000), outcomeKey, result: null, voided: false }],
  pauses: { callUntil: null, whatsappUntil: null, reasonKey: null },
  today: { inAgentList: false, inWhatsappList: false },
  ownership: null,
});
const reasons = (key: string) => evaluateEligibility(withCall(key), config, NOW, "CALL").reasons.map((r) => r.code);

describe("recently called ignores unanswered calls", () => {
  it("No Answer and Power Off do not count as speaking to the customer", () => {
    expect(reasons("NO_ANSWER")).not.toContain("RECENTLY_CALLED");
    expect(reasons("POWER_OFF")).not.toContain("RECENTLY_CALLED");
  });
  it("a dropped call counts as connected", () => {
    expect(reasons("CALL_DROPPED")).toContain("RECENTLY_CALLED");
  });
  it("Already Called counts as connected", () => {
    expect(reasons("ALREADY_CALLED")).toContain("RECENTLY_CALLED");
  });
});
