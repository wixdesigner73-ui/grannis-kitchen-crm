import { describe, expect, it } from "vitest";
import { buildBadges } from "@/lib/workspace/badges";
import { hardBlock, type BlockFacts } from "@/lib/workspace/block";
import { indexForKey, shortcutFor } from "@/lib/workspace/keys";
import { dedupeQueue, moveToEnd, nextUnhandled, orderQueue, type QueueRow } from "@/lib/workspace/queue";
import { reasonLine } from "@/lib/workspace/reason";
import { parseSearch, phoneTail } from "@/lib/workspace/search";

const row = (customerId: string, group: QueueRow["group"], priority = 0, skippedAt: Date | null = null): QueueRow => ({ customerId, group, priority, skippedAt });
const ids = (rows: QueueRow[]) => rows.map((r) => r.customerId);

describe("orderQueue", () => {
  it("callbacks first, then carried forward, then today; higher priority first inside a group", () => {
    const out = orderQueue([row("t1", "TODAY", 90), row("c1", "CARRIED", 10), row("b1", "CALLBACK", 1), row("t2", "TODAY", 95), row("c2", "CARRIED", 50)]);
    expect(ids(out)).toEqual(["b1", "c2", "c1", "t2", "t1"]);
  });
  it("a skipped customer goes to the bottom, in the order skipped, not back to the top", () => {
    const early = new Date("2026-11-11T05:00:00Z");
    const late = new Date("2026-11-11T06:00:00Z");
    const out = orderQueue([row("b1", "CALLBACK", 99, late), row("t1", "TODAY", 1), row("c1", "CARRIED", 5, early), row("t2", "TODAY", 2)]);
    expect(ids(out)).toEqual(["t2", "t1", "c1", "b1"]);
  });
  it("the same order every time for ties", () => {
    expect(ids(orderQueue([row("b", "TODAY"), row("a", "TODAY")]))).toEqual(["a", "b"]);
  });
  it("a customer in two groups appears once, in the higher group, and keeps a skip", () => {
    const skipped = new Date("2026-11-11T05:00:00Z");
    const out = dedupeQueue([row("x", "CARRIED", 3, skipped), row("x", "CALLBACK", 3)]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ group: "CALLBACK", skippedAt: skipped });
  });
});

describe("nextUnhandled", () => {
  const rows = [row("a", "CALLBACK"), row("b", "CARRIED"), row("c", "TODAY"), row("d", "TODAY")];
  it("is the top-most unhandled customer, not the row after the one opened", () => {
    // the agent opened "c" from the middle; "a" is still unhandled, so the next customer is "a"
    expect(nextUnhandled(rows, new Set(["c"]))?.customerId).toBe("a");
    expect(nextUnhandled(rows, new Set(["a", "c"]))?.customerId).toBe("b");
  });
  it("is null when everything is handled", () => {
    expect(nextUnhandled(rows, new Set(["a", "b", "c", "d"]))).toBeNull();
  });
  it("never returns the customer who was just skipped", () => {
    expect(nextUnhandled(rows, new Set(["a", "b", "c"]), "d")).toBeNull();
    expect(nextUnhandled(rows, new Set(), "a")?.customerId).toBe("b");
  });
  it("moveToEnd moves a skipped row down", () => {
    expect(ids(moveToEnd(rows, "a"))).toEqual(["b", "c", "d", "a"]);
    expect(ids(moveToEnd(rows, "zzz"))).toEqual(["a", "b", "c", "d"]);
  });
});

describe("reasonLine", () => {
  const now = new Date("2026-11-11T07:00:00Z");
  const base = { now, callbackDueAt: null, carriedFrom: null, averageReorderDays: null, lastOrderDate: null, leadCategoryLabel: null };
  it("says how often the customer reorders and how long ago they last ordered", () => {
    const line = reasonLine({ ...base, group: "TODAY", averageReorderDays: 28.4, lastOrderDate: new Date("2026-10-11T07:00:00Z") });
    expect(line).toBe("Usually reorders every 28 days, last order 31 days ago");
  });
  it("starts with the callback or the carried-forward day", () => {
    expect(reasonLine({ ...base, group: "CALLBACK", callbackDueAt: new Date("2026-11-11T05:00:00Z") })).toMatch(/^Callback due now/);
    expect(reasonLine({ ...base, group: "CALLBACK", callbackDueAt: new Date("2026-11-11T09:00:00Z") })).toMatch(/^Callback due later today/);
    expect(reasonLine({ ...base, group: "CARRIED", carriedFrom: "4 Nov", lastOrderDate: new Date("2026-10-31T07:00:00Z") })).toBe("Carried forward from 4 Nov · last order 11 days ago");
  });
  it("falls back to the lead category, then to no orders", () => {
    expect(reasonLine({ ...base, group: "TODAY", leadCategoryLabel: "Lapsed customer" })).toBe("Lapsed customer");
    expect(reasonLine({ ...base, group: "TODAY" })).toBe("No orders yet");
    expect(reasonLine({ ...base, group: "SEARCH" })).toBe("Found by search, not on your list · no orders yet");
  });
});

describe("buildBadges", () => {
  const now = new Date("2026-11-11T07:00:00Z");
  const base = { now, lastOrderReturned: false, complaintCallDates: [], assignedAgentId: "me", assignedAgentName: "Me", meId: "me" };
  it("no badges for a clean customer who is mine", () => {
    expect(buildBadges(base)).toEqual([]);
  });
  it("returned order, complaint inside 90 days, owned by another agent", () => {
    const out = buildBadges({ ...base, lastOrderReturned: true, complaintCallDates: [new Date("2026-09-01T00:00:00Z")], assignedAgentId: "other", assignedAgentName: "Sara" });
    expect(out.map((b) => b.key)).toEqual(["RETURNED_ORDER", "COMPLAINT", "OWNED_BY_OTHER"]);
    expect(out[2].label).toBe("Owned by Sara");
  });
  it("a complaint older than 90 days is not shown; there is no pending-sale badge yet", () => {
    expect(buildBadges({ ...base, complaintCallDates: [new Date("2026-07-01T00:00:00Z")] })).toEqual([]);
    expect(buildBadges({ ...base, lastOrderReturned: true }).some((b) => (b.key as string) === "PENDING_SALE")).toBe(false);
  });
});

describe("hardBlock (hard blocks only)", () => {
  const ok: BlockFacts = { context: "LIST", blacklisted: false, activeStopReason: null, pausedUntil: null, today: "2026-11-11", orderedSinceListed: false, assignmentState: "PENDING" };
  it("lets a normal listed customer through", () => {
    expect(hardBlock(ok)).toBeNull();
  });
  it("blocks the Stop list, a blacklist, a pause, an order since, and an already-worked number", () => {
    expect(hardBlock({ ...ok, activeStopReason: "COMPLAINT" })).toMatch(/Stop list/);
    expect(hardBlock({ ...ok, blacklisted: true })).toMatch(/Do Not Call Again/);
    expect(hardBlock({ ...ok, pausedUntil: "2026-11-15" })).toMatch(/paused until 2026-11-15/);
    expect(hardBlock({ ...ok, orderedSinceListed: true })).toMatch(/ordered since/);
    expect(hardBlock({ ...ok, assignmentState: "COMPLETED" })).toMatch(/already been worked/);
  });
  it("a pause that ends today or earlier does not block", () => {
    expect(hardBlock({ ...ok, pausedUntil: "2026-11-11" })).toBeNull();
  });
  it("from search only the Stop list and blacklist stop the agent", () => {
    const search: BlockFacts = { ...ok, context: "SEARCH", assignmentState: "NONE", pausedUntil: "2026-12-01", orderedSinceListed: true };
    expect(hardBlock(search)).toBeNull();
    expect(hardBlock({ ...search, activeStopReason: "WRONG_NUMBER" })).toMatch(/Stop list/);
    expect(hardBlock({ ...search, blacklisted: true })).toMatch(/Do Not Call Again/);
  });
});

describe("number keys", () => {
  it("1 to 9 then 0, and only for buttons that exist", () => {
    expect(shortcutFor(0)).toBe("1");
    expect(shortcutFor(9)).toBe("0");
    expect(shortcutFor(10)).toBeNull();
    expect(indexForKey("3", 12)).toBe(2);
    expect(indexForKey("0", 12)).toBe(9);
    expect(indexForKey("5", 4)).toBeNull();
    expect(indexForKey("a", 12)).toBeNull();
  });
});

describe("parseSearch", () => {
  it("reads a whole number in any format as the same phone", () => {
    const a = parseSearch("0300-1234567");
    const b = parseSearch("+92 300 1234567");
    const c = parseSearch("923001234567");
    for (const q of [a, b, c]) expect(q).toMatchObject({ kind: "PHONE", e164: "+923001234567" });
  });
  it("part of a number matches the same tail whatever the start", () => {
    expect(parseSearch("123456")).toEqual({ kind: "PARTIAL_PHONE", tail: "123456" });
    expect(phoneTail("0300123")).toBe("300123");
    expect(phoneTail("92300123")).toBe("92300123"); // too short to be a country code: left alone
    expect(phoneTail("923001234567")).toBe("3001234567");
  });
  it("names, and too-short input", () => {
    expect(parseSearch("  Nadia ")).toEqual({ kind: "NAME", text: "Nadia" });
    expect(parseSearch("n")).toEqual({ kind: "EMPTY" });
    expect(parseSearch("12")).toEqual({ kind: "EMPTY" });
  });
});
