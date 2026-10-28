import { describe, expect, it } from "vitest";
import { evaluateBoth, evaluateEligibility } from "@/lib/eligibility/evaluate";
import type { Channel, EligibilityConfig, EligibilityInput, OrderFact } from "@/lib/eligibility/types";
import { instantFromKarachi } from "@/lib/time";

const NOW = instantFromKarachi("2026-11-30", 11 * 60); // a Monday, 11:00 Karachi
const at = (key: string, hour = 10) => instantFromKarachi(key, hour * 60);
const daysAgo = (days: number, hour = 11) => new Date(NOW.getTime() - days * 86_400_000 + (hour - 11) * 3_600_000);

const config: EligibilityConfig = { recentOrderDays: 14, recentlyCalledDays: 3, finalStatusBufferDays: 17, firstReorderDays: 30, pendingSalesMode: false };
let n = 0;
const order = (over: Partial<OrderFact> = {}): OrderFact => ({
  id: `o${++n}`, orderDate: daysAgo(40), state: "DELIVERED", isReplacement: false, isSynthetic: false, deliveredAt: null, total: 3000, channel: "WEBSITE", invoiceNo: "#1", ...over,
});
const input = (over: Partial<EligibilityInput> = {}): EligibilityInput => ({
  customer: { id: "c1", name: "Ayesha Khan", phoneStatus: "VALID", phoneE164: "+923001234567", isTestPhone: false, controlGroup: false },
  stopEntries: [], pendingSales: [], orders: [order({ orderDate: daysAgo(40) })], calls: [],
  pauses: { callUntil: null, whatsappUntil: null, reasonKey: null }, today: { inAgentList: false, inWhatsappList: false }, ownership: null, ...over,
});
const run = (i: EligibilityInput, channel: Channel = "CALL", c: EligibilityConfig = config) => evaluateEligibility(i, c, NOW, channel);
const codes = (i: EligibilityInput, channel: Channel = "CALL", c: EligibilityConfig = config) => run(i, channel, c).reasons.map((r) => r.code);

describe("a customer with nothing in the way", () => {
  it("may be called", () => {
    const r = run(input());
    expect(r).toMatchObject({ eligible: true, group: "NORMAL", channel: "CALL" });
    expect(r.reasons).toEqual([]);
    expect(r.explain).toEqual([]);
  });
  it("may be messaged when they are due (cycle reached, last order settled)", () => {
    expect(run(input(), "WHATSAPP")).toMatchObject({ eligible: true });
  });
});

describe("phone", () => {
  it("an invalid phone blocks both channels", () => {
    const i = input({ customer: { ...input().customer, phoneStatus: "INVALID", phoneE164: null } });
    expect(codes(i, "CALL")).toEqual(["INVALID_PHONE"]);
    expect(codes(i, "WHATSAPP")).toContain("INVALID_PHONE");
    expect(run(i).eligible).toBe(false);
  });
  it("a missing E.164 number counts as invalid", () => {
    expect(codes(input({ customer: { ...input().customer, phoneE164: null } }))).toContain("INVALID_PHONE");
  });
  it("a test phone blocks both", () => {
    const i = input({ customer: { ...input().customer, isTestPhone: true } });
    expect(codes(i, "CALL")).toEqual(["TEST_PHONE"]);
    expect(codes(i, "WHATSAPP")).toContain("TEST_PHONE");
  });
});

describe("Stop list", () => {
  it("blocks both channels, with the reason, the date and the note", () => {
    const i = input({ stopEntries: [{ reason: "COMPLAINT", addedAt: at("2026-11-02"), note: "Damaged pack" }] });
    for (const channel of ["CALL", "WHATSAPP"] as const) expect(run(i, channel).eligible).toBe(false);
    const r = run(i).reasons[0];
    expect(r).toMatchObject({ code: "STOP_LIST", blocks: ["CALL", "WHATSAPP"], until: null });
    expect(r.detail).toContain("Complaint / issue with last order");
    expect(r.detail).toContain("2 Nov 2026");
    expect(r.detail).toContain("Damaged pack");
  });
  it("one reason per active entry", () => {
    const i = input({ stopEntries: [{ reason: "COMPLAINT", addedAt: at("2026-11-02"), note: null }, { reason: "WRONG_NUMBER", addedAt: at("2026-11-03"), note: null }] });
    expect(codes(i)).toEqual(["STOP_LIST", "STOP_LIST"]);
  });
  it("a cleared entry is not passed in, so the customer is eligible again", () => {
    expect(run(input({ stopEntries: [] })).eligible).toBe(true);
  });
  it("a WhatsApp STOP reply blocks calls as well (never contacted on any platform)", () => {
    expect(run(input({ stopEntries: [{ reason: "WHATSAPP_STOP", addedAt: at("2026-11-02"), note: null }] }), "CALL").eligible).toBe(false);
  });
});

describe("pending sale and the older 'Ordered' outcome", () => {
  const sale = { status: "PENDING" as const, expectedPunchDate: "2026-12-01", expiresAfter: "2026-12-03", agentName: "Ali" };
  it("a pending sale blocks both channels and says who and when", () => {
    const i = input({ pendingSales: [sale] });
    expect(codes(i, "CALL")).toContain("PENDING_SALE");
    expect(run(i, "WHATSAPP").eligible).toBe(false);
    expect(run(i).reasons.find((r) => r.code === "PENDING_SALE")).toMatchObject({ until: "2026-12-03" });
    expect(run(i).explain.join(" ")).toContain("from Ali");
  });
  it("an expired, confirmed or cancelled sale does not block", () => {
    expect(codes(input({ pendingSales: [{ ...sale, expiresAfter: "2026-11-29" }] }))).not.toContain("PENDING_SALE");
    expect(codes(input({ pendingSales: [{ ...sale, status: "CONFIRMED" }] }))).not.toContain("PENDING_SALE");
    expect(codes(input({ pendingSales: [{ ...sale, status: "CANCELLED" }] }))).not.toContain("PENDING_SALE");
  });
  it("until pending sales are on, an agent's Ordered call blocks for the recent-order window", () => {
    const call = { at: daysAgo(5), outcomeKey: "ORDERED", result: "CONNECTED" as const, voided: false };
    expect(codes(input({ calls: [call] }), "WHATSAPP")).toContain("LEGACY_CALL_SALE");
    expect(run(input({ calls: [call] })).eligible).toBe(false);
  });
  it("the same call does not count as a sale once pending sales are on", () => {
    const call = { at: daysAgo(5), outcomeKey: "ORDERED", result: "CONNECTED" as const, voided: false };
    expect(codes(input({ calls: [call] }), "CALL", { ...config, pendingSalesMode: true })).not.toContain("LEGACY_CALL_SALE");
  });
  it("a voided Ordered call is ignored", () => {
    expect(codes(input({ calls: [{ at: daysAgo(5), outcomeKey: "ORDERED", result: null, voided: true }] }))).not.toContain("LEGACY_CALL_SALE");
  });
  it("the order the old outcome made counts the same way", () => {
    expect(codes(input({ orders: [order({ orderDate: daysAgo(5), isSynthetic: true })] }))).toContain("LEGACY_CALL_SALE");
  });
  it("boundary: 13 days blocks, 14 does not (default window 14)", () => {
    expect(codes(input({ calls: [{ at: daysAgo(13), outcomeKey: "ORDERED", result: null, voided: false }] }))).toContain("LEGACY_CALL_SALE");
    expect(codes(input({ calls: [{ at: daysAgo(14), outcomeKey: "ORDERED", result: null, voided: false }] }))).not.toContain("LEGACY_CALL_SALE");
  });
});

describe("recent order, any channel", () => {
  it("boundary: 13 days blocks, 14 and 15 do not", () => {
    expect(codes(input({ orders: [order({ orderDate: daysAgo(13) })] }))).toContain("RECENT_ORDER");
    expect(codes(input({ orders: [order({ orderDate: daysAgo(14) })] }))).not.toContain("RECENT_ORDER");
    expect(codes(input({ orders: [order({ orderDate: daysAgo(15) })] }))).not.toContain("RECENT_ORDER");
  });
  it("any channel counts: website, call, WhatsApp and CSR orders", () => {
    for (const channel of ["WEBSITE", "CALL", "WHATSAPP", "CSR"]) {
      expect(codes(input({ orders: [order({ orderDate: daysAgo(3), channel })] }))).toContain("RECENT_ORDER");
    }
  });
  it("says when it ends", () => {
    const r = run(input({ orders: [order({ orderDate: daysAgo(10) })] })).reasons.find((x) => x.code === "RECENT_ORDER")!;
    expect(r.until).toBe("2026-12-04");
    expect(r.detail).toContain("Ordered 10 days ago");
  });
  it("a cancelled or returned order is not a recent sale", () => {
    expect(codes(input({ orders: [order({ orderDate: daysAgo(3), state: "CANCELLED" })] }))).not.toContain("RECENT_ORDER");
    expect(codes(input({ orders: [order({ orderDate: daysAgo(3), state: "RETURNED" })] }))).not.toContain("RECENT_ORDER");
  });
  it("a delivered replacement is not a sale", () => {
    expect(codes(input({ orders: [order({ orderDate: daysAgo(3), isReplacement: true })] }))).not.toContain("RECENT_ORDER");
  });
  it("the window is a setting", () => {
    const i = input({ orders: [order({ orderDate: daysAgo(20) })] });
    expect(codes(i)).not.toContain("RECENT_ORDER");
    expect(codes(i, "CALL", { ...config, recentOrderDays: 30 })).toContain("RECENT_ORDER");
  });
});

describe("order in progress", () => {
  it.each(["OPEN", "SHIPPED", "UNMAPPED"] as const)("a %s order blocks, however old", (state) => {
    expect(codes(input({ orders: [order({ orderDate: daysAgo(60), state })] }), "WHATSAPP")).toContain("ORDER_IN_PROGRESS");
  });
  it("a replacement in progress blocks", () => {
    expect(codes(input({ orders: [order({ orderDate: daysAgo(5), state: "SHIPPED", isReplacement: true })] }))).toContain("ORDER_IN_PROGRESS");
  });
  it("a delivered order does not", () => {
    expect(codes(input())).not.toContain("ORDER_IN_PROGRESS");
  });
});

describe("called recently: only calls that connected", () => {
  const call = (hoursAgo: number, over: Partial<{ outcomeKey: string; result: "CONNECTED" | "BUSY" | "NO_ANSWER" | null; voided: boolean }> = {}) => ({
    at: new Date(NOW.getTime() - hoursAgo * 3_600_000), outcomeKey: "ALREADY_USING", result: "CONNECTED" as const, voided: false, ...over,
  });
  it("2.9 days ago blocks, 3.1 days ago does not", () => {
    expect(codes(input({ calls: [call(2.9 * 24)] }))).toContain("RECENTLY_CALLED");
    expect(codes(input({ calls: [call(3.1 * 24)] }))).not.toContain("RECENTLY_CALLED");
  });
  it("an unanswered or busy attempt does not count (it follows its retry rule)", () => {
    expect(codes(input({ calls: [call(5, { outcomeKey: "NO_ANSWER", result: "NO_ANSWER" })] }))).not.toContain("RECENTLY_CALLED");
    expect(codes(input({ calls: [call(5, { outcomeKey: "BUSY", result: "BUSY" })] }))).not.toContain("RECENTLY_CALLED");
  });
  it("an older call without a result is judged by its outcome", () => {
    expect(codes(input({ calls: [call(5, { outcomeKey: "NO_ANSWER", result: null })] }))).not.toContain("RECENTLY_CALLED");
    expect(codes(input({ calls: [call(5, { outcomeKey: "FOLLOW_UP", result: null })] }))).toContain("RECENTLY_CALLED");
  });
  it("a voided call is ignored", () => {
    expect(codes(input({ calls: [call(5, { voided: true })] }))).not.toContain("RECENTLY_CALLED");
  });
  it("an earlier unanswered attempt does not hide a connected call before it", () => {
    expect(codes(input({ calls: [call(3, { outcomeKey: "NO_ANSWER", result: "NO_ANSWER" }), call(30)] }))).toContain("RECENTLY_CALLED");
  });
  it("blocks WhatsApp too, and says when it ends", () => {
    expect(codes(input({ calls: [call(5)] }), "WHATSAPP")).toContain("RECENTLY_CALLED");
    expect(run(input({ calls: [call(5)] })).reasons[0].until).toBe("2026-12-03");
  });
  it("the window is a setting", () => {
    expect(codes(input({ calls: [call(4 * 24)] }), "CALL", { ...config, recentlyCalledDays: 7 })).toContain("RECENTLY_CALLED");
  });
});

describe("pauses from dispositions, each for its own channel", () => {
  const paused = (over: Partial<EligibilityInput["pauses"]>) => input({ pauses: { callUntil: null, whatsappUntil: null, reasonKey: "ALREADY_USING", ...over } });
  it("a call pause blocks calls but not WhatsApp", () => {
    const i = paused({ callUntil: "2026-12-10" });
    expect(run(i, "CALL")).toMatchObject({ eligible: false });
    expect(codes(i, "CALL")).toEqual(["PAUSED"]);
    expect(codes(i, "WHATSAPP")).not.toContain("PAUSED");
  });
  it("a WhatsApp pause blocks WhatsApp but not calls", () => {
    const i = paused({ whatsappUntil: "2026-12-10", reasonKey: "DETAILS_ON_WHATSAPP" });
    expect(run(i, "CALL").eligible).toBe(true);
    expect(codes(i, "WHATSAPP")).toContain("PAUSED");
  });
  it("Order from Website is its own reason and can block both", () => {
    const i = paused({ callUntil: "2026-12-05", whatsappUntil: "2026-12-05", reasonKey: "ORDER_FROM_WEBSITE" });
    expect(codes(i, "CALL")).toEqual(["WEBSITE_WAIT"]);
    expect(codes(i, "WHATSAPP")).toContain("WEBSITE_WAIT");
    expect(run(i).explain[0]).toContain("order from the website");
  });
  it("on the day the pause ends the customer may be contacted", () => {
    expect(codes(paused({ callUntil: "2026-11-30" }))).not.toContain("PAUSED");
    expect(codes(paused({ callUntil: "2026-12-01" }))).toContain("PAUSED");
  });
  it("shows the end date", () => {
    expect(run(paused({ callUntil: "2026-12-10" })).reasons[0]).toMatchObject({ until: "2026-12-10" });
  });
});

describe("a cancelled or returned last order", () => {
  it("routes to the follow-up group without blocking", () => {
    const r = run(input({ orders: [order({ orderDate: daysAgo(30), state: "RETURNED" })] }));
    expect(r.group).toBe("RETURN_FOLLOWUP");
    expect(r.eligible).toBe(true);
    expect(r.reasons).toHaveLength(1);
    expect(r.reasons[0]).toMatchObject({ code: "LAST_ORDER_CANCELLED_OR_RETURNED", blocks: [] });
  });
  it("only the LAST order decides", () => {
    const i = input({ orders: [order({ orderDate: daysAgo(60), state: "RETURNED" }), order({ orderDate: daysAgo(30) })] });
    expect(run(i).group).toBe("NORMAL");
  });
  it("a replacement or agent-recorded order does not decide", () => {
    const i = input({ orders: [order({ orderDate: daysAgo(60) }), order({ orderDate: daysAgo(30), state: "CANCELLED", isReplacement: true })] });
    expect(run(i).group).toBe("NORMAL");
  });
});

describe("never both channels on the same day", () => {
  it("someone in today's WhatsApp list is not given to an agent", () => {
    expect(codes(input({ today: { inAgentList: false, inWhatsappList: true } }), "CALL")).toEqual(["IN_WHATSAPP_LIST_TODAY"]);
  });
  it("someone in an agent's list today is not messaged", () => {
    expect(codes(input({ today: { inAgentList: true, inWhatsappList: false } }), "WHATSAPP")).toEqual(["IN_AGENT_LIST_TODAY"]);
  });
  it("being in an agent's list does not block the call itself", () => {
    expect(run(input({ today: { inAgentList: true, inWhatsappList: false } }), "CALL").eligible).toBe(true);
  });
  it("on a Sunday there is no agent list, so only the other protections apply", () => {
    expect(run(input({ today: { inAgentList: false, inWhatsappList: false } }), "WHATSAPP").eligible).toBe(true);
  });
});

describe("WhatsApp only", () => {
  it("the control group is not messaged but can be called", () => {
    const i = input({ customer: { ...input().customer, controlGroup: true } });
    expect(codes(i, "WHATSAPP")).toEqual(["CONTROL_GROUP"]);
    expect(run(i, "CALL").eligible).toBe(true);
  });
  it("the owning agent gets time to call first while on duty", () => {
    const i = input({ ownership: { ownerName: "Sana", ownerOnDuty: true, protectedUntil: "2026-12-05" } });
    expect(codes(i, "WHATSAPP")).toEqual(["OWNER_PROTECTION"]);
    expect(run(i, "WHATSAPP").explain[0]).toContain("Sana");
  });
  it("an owner on leave does not hold the customer back", () => {
    expect(codes(input({ ownership: { ownerName: "Sana", ownerOnDuty: false, protectedUntil: "2026-12-05" } }), "WHATSAPP")).toEqual([]);
  });
  it("someone who is not due is not messaged, and the reason says why", () => {
    const i = input({ orders: [order({ orderDate: daysAgo(20) })] }); // delivered 20 days ago, first reorder after 30
    const r = run(i, "WHATSAPP");
    expect(r.reasons.map((x) => x.code)).toEqual(["NOT_DUE"]);
    expect(r.reasons[0]).toMatchObject({ until: "2026-12-10" });
    expect(run(i, "CALL").eligible).toBe(true);
  });
});

describe("several reasons at once, and repeatable answers", () => {
  const busy = input({
    stopEntries: [{ reason: "COMPLAINT", addedAt: at("2026-11-02"), note: null }],
    orders: [order({ orderDate: daysAgo(4) })],
    calls: [{ at: daysAgo(1), outcomeKey: "ALREADY_USING", result: "CONNECTED", voided: false }],
  });
  it("lists every reason, not only the first", () => {
    expect(codes(busy)).toEqual(["STOP_LIST", "RECENT_ORDER", "RECENTLY_CALLED"]);
  });
  it("gives one sentence per reason, in the same order", () => {
    const r = run(busy);
    expect(r.explain).toHaveLength(r.reasons.length);
    expect(r.explain).toEqual(r.reasons.map((x) => x.detail));
  });
  it("gives the same answer when run twice", () => {
    expect(run(busy)).toEqual(run(busy));
  });
  it("evaluateBoth answers for both channels", () => {
    const both = evaluateBoth(busy, config, NOW);
    expect(both.CALL.channel).toBe("CALL");
    expect(both.WHATSAPP.channel).toBe("WHATSAPP");
    expect(both.WHATSAPP.eligible).toBe(false);
  });
  it("the result follows the settings", () => {
    const i = input({ orders: [order({ orderDate: daysAgo(10) })] });
    expect(run(i).eligible).toBe(false);
    expect(run(i, "CALL", { ...config, recentOrderDays: 7 }).eligible).toBe(true);
  });
  it("a Complaint blocks both channels even with nothing else going on", () => {
    const i = input({ stopEntries: [{ reason: "COMPLAINT", addedAt: at("2026-11-02"), note: "x" }] });
    expect(run(i, "CALL").eligible).toBe(false);
    expect(run(i, "WHATSAPP").eligible).toBe(false);
  });
});

describe("WhatsApp file rules (T17)", () => {
  const gap14: EligibilityConfig = { ...config, whatsappMinGapDays: 14 };

  it("a regular customer of an agent is never messaged, but may still be called", () => {
    const i = input({ whatsappExcluded: { label: "Bilal's regulars", since: at("2026-11-02") } });
    expect(codes(i, "WHATSAPP")).toContain("WHATSAPP_EXCLUDED");
    expect(run(i, "WHATSAPP").eligible).toBe(false);
    expect(run(i, "CALL").eligible).toBe(true);
    expect(run(i, "WHATSAPP").explain.join(" ")).toContain("Bilal's regulars");
  });
  it("being messaged recently blocks WhatsApp only, until the gap has passed", () => {
    const sent = (days: number) => input({ lastWhatsappSentAt: daysAgo(days) });
    expect(codes(sent(13), "WHATSAPP", gap14)).toContain("RECENTLY_MESSAGED");
    expect(codes(sent(14), "WHATSAPP", gap14)).not.toContain("RECENTLY_MESSAGED");
    expect(run(sent(13), "CALL", gap14).eligible).toBe(true);
    const r = run(sent(5), "WHATSAPP", gap14).reasons.find((x) => x.code === "RECENTLY_MESSAGED");
    expect(r?.until).toBe("2026-12-09");
    expect(r?.blocks).toEqual(["WHATSAPP"]);
  });
  it("a gap of 0 turns the rule off, and old callers without the new fields are unaffected", () => {
    expect(codes(input({ lastWhatsappSentAt: daysAgo(1) }), "WHATSAPP", { ...config, whatsappMinGapDays: 0 })).not.toContain("RECENTLY_MESSAGED");
    expect(run(input(), "WHATSAPP").eligible).toBe(true);
  });
});
