import { describe, expect, it } from "vitest";
import { formatKarachi } from "@/lib/time";
import { monthKeyOf, parseHistoryCallDate, parseHistoryOrderDate } from "@/lib/history/dates";
import { classifyHistoryStatus } from "@/lib/history/status";
import { callDedupeKey, mapCall, normaliseAgentName } from "@/lib/history/calls";
import { detectBigCallLayout, detectOrderLayout, detectSmallCallLayout, parseDurationSecs } from "@/lib/history/layout";
import { dueByWeek, draftBlockUntil, invoiceKind, isStaleInProgress, laterDay, newCustomerNextContact } from "@/lib/history/rules";
import { breakdownUnmatched, nearReason } from "@/lib/history/near-match";

describe("dates", () => {
  it("orders are year first, calls are day first, both Karachi time", () => {
    const o = parseHistoryOrderDate("2026-03-04 19:30");
    const c = parseHistoryCallDate("04-03-2026 19:30");
    expect(o.ok && formatKarachi(o.date)).toBe(c.ok && formatKarachi(c.date));
    expect(o.ok && o.date.toISOString()).toBe("2026-03-04T14:30:00.000Z");
  });
  it("refuses everything else", () => {
    for (const v of ["2026-03-04", "04-03-2026 19:30", "2026/03/04 19:30", "2026-13-04 10:00", "2026-02-30 10:00", "2026-03-04 24:00", "", null, 46000, new Date()]) {
      expect(parseHistoryOrderDate(v).ok).toBe(false);
    }
    for (const v of ["2026-03-04 19:30", "32-01-2026 10:00", "04-03-26 10:00", "04-03-2026 10:60"]) expect(parseHistoryCallDate(v).ok).toBe(false);
  });
  it("month key follows the Karachi calendar", () => {
    expect(monthKeyOf(new Date("2026-03-31T19:30:00Z"))).toBe("2026-04"); // 00:30 on 1 April in Karachi
    expect(monthKeyOf(new Date("2026-03-31T18:30:00Z"))).toBe("2026-03");
  });
});

describe("order status table", () => {
  const s = (a: string, b: string, c = "") => classifyHistoryStatus(a, b, c);
  it("skips drafts, merged and duplicates", () => {
    expect(s("draft", "delivered")).toMatchObject({ kind: "SKIP", reason: "DRAFT" });
    expect(s("merged", "cancelled")).toMatchObject({ kind: "SKIP", reason: "MERGED" });
    expect(s("final", "merged")).toMatchObject({ kind: "SKIP", reason: "MERGED" });
    expect(s("canceled", "duplicate", "multiple_orders")).toMatchObject({ kind: "SKIP", reason: "DUPLICATE" });
  });
  it("an order-level cancel wins", () => {
    expect(s("canceled", "Return Pending")).toMatchObject({ state: "CANCELLED" });
    expect(s("cancelled", "delivered")).toMatchObject({ state: "CANCELLED" });
  });
  it("shipping status decides, ops status only fills a blank", () => {
    expect(s("final", "delivered", "dispatched")).toMatchObject({ state: "DELIVERED" });
    expect(s("final", "returned", "dispatched")).toMatchObject({ state: "RETURNED" });
    expect(s("final", "Return Pending", "return_pending")).toMatchObject({ state: "RETURNED" });
    expect(s("final", "Return in Progress")).toMatchObject({ state: "RETURNED" });
    expect(s("final", "cancelled", "ops_rejected")).toMatchObject({ state: "CANCELLED" });
    for (const w of ["dispatched", "In Transit", "out for delivery", "Picked By Courier", "attempted", "shipper advice", "waiting for advice", "Waiting For Advice"]) expect(s("final", w)).toMatchObject({ state: "SHIPPED" });
    for (const w of ["shipment booked", "ordered", "hold"]) expect(s("final", w)).toMatchObject({ state: "OPEN" });
    expect(s("pending", "ordered", "dispatched")).toMatchObject({ state: "OPEN" });
    expect(s("final", "", "delivered")).toMatchObject({ state: "DELIVERED" });
    expect(s("final", "", "return_pending")).toMatchObject({ state: "RETURNED" });
    expect(s("final", "", "in_transit")).toMatchObject({ state: "SHIPPED" });
    expect(s("final", "", "")).toMatchObject({ state: "OPEN" });
  });
  it("an unknown word is held, never guessed", () => {
    expect(s("final", "shopify fulfilled")).toEqual({ kind: "HELD", word: "shopify fulfilled" });
  });
});

describe("call mapping", () => {
  it("maps results as agreed", () => {
    expect(mapCall("outbound", "ANSWER")).toEqual({ keep: true, result: "CONNECTED", dropped: false, direction: "OUTBOUND" });
    expect(mapCall("outbound", "Answered")).toMatchObject({ result: "CONNECTED" });
    expect(mapCall("outbound", "Drop")).toMatchObject({ result: "CONNECTED", dropped: true });
    for (const d of ["NOANSWER", "Not Answered", "CANCEL", "Cancel", "CHANUNAVAIL"]) expect(mapCall("outbound", d)).toMatchObject({ result: "NO_ANSWER" });
    expect(mapCall("outbound", "BUSY")).toMatchObject({ result: "BUSY" });
    expect(mapCall("outbound", "Busy")).toMatchObject({ result: "BUSY" });
  });
  it("an answered inbound call is a contact; a missed one is not our attempt", () => {
    expect(mapCall("inbound", "ANSWER")).toMatchObject({ keep: true, direction: "INBOUND", result: "CONNECTED" });
    expect(mapCall("inbound", "NOANSWER")).toEqual({ keep: false, reason: "INBOUND_MISSED" });
  });
  it("skips IVR, system and robo calls", () => {
    for (const d of ["ivrdrop", "abandon", "agents_unavailable", "failed", "CONGESTION"]) expect(mapCall("outbound", d)).toEqual({ keep: false, reason: "SYSTEM" });
    expect(mapCall("robo-call", "ANSWER")).toEqual({ keep: false, reason: "ROBO" });
    expect(mapCall("", "")).toEqual({ keep: false, reason: "BLANK" });
  });
  it("an unknown word is reported", () => {
    expect(mapCall("outbound", "weird")).toMatchObject({ keep: false, reason: "UNKNOWN", word: "weird" });
  });
  it("dedupe keys: id for the big file, phone + start + agent for the small one", () => {
    const at = new Date("2026-03-04T14:30:00Z");
    expect(callDedupeKey({ file: "BIG", externalId: "99", phoneE164: "+923001234567", calledAt: at, agentKey: "x" })).toBe("big:99");
    const a = callDedupeKey({ file: "SMALL", phoneE164: "+923001234567", calledAt: at, agentKey: "huma" });
    expect(a).toBe(callDedupeKey({ file: "SMALL", phoneE164: "+923001234567", calledAt: at, agentKey: "huma" }));
    expect(a).not.toBe(callDedupeKey({ file: "SMALL", phoneE164: "+923001234567", calledAt: at, agentKey: "laiba" }));
  });
  it("agent names: strip Miss / Mr / Mrs and spaces", () => {
    expect(normaliseAgentName(" Miss Huma ")).toBe("huma");
    expect(normaliseAgentName("Mr Haris ijaz")).toBe("haris ijaz");
    expect(normaliseAgentName("Haris ijaz")).toBe("haris ijaz");
    expect(normaliseAgentName("Mrs Amama   Afzaal")).toBe("amama afzaal");
    expect(normaliseAgentName("Mr Muzamil grannis_admin")).toBe("muzamil grannis_admin");
    expect(normaliseAgentName(null)).toBe("");
  });
});

describe("file layouts", () => {
  it("order files: needs the six core columns, accepts the extras", () => {
    const ok = detectOrderLayout(["Invoice", "Date", "Customer", "Phone", "Total", "Order status", "Shipping status", "Ops status", "Store order ID"]);
    expect(ok.ok && ok.cols.storeOrderId).toBe(8);
    expect(detectOrderLayout(["Invoice", "Date"])).toEqual({ ok: false, missing: ["phone", "total", "order status", "shipping status"] });
  });
  it("big call file is found by header names", () => {
    const h = ["id", "start_date", "end_date", "call_duration", "answered_secs", "call_type", "cell_number", "customer_name", "call_dispistion", "agent_disposition", "comments", "agent_extension", "agent_name"];
    const r = detectBigCallLayout(h);
    expect(r.ok && r.cols.disp).toBe(8);
    expect(detectBigCallLayout(["id"]).ok).toBe(false);
  });

  const header = [null, "Recording", "Start Date", "End Date", "Total Duration", "Call Duration", "Call Type", "External ID", "Cell Number", "Customer Name", "Call Disposition", "Agent Extension", "Agent Name", "Hangup By", "Hangup Reason", "Order ID", "Calling No", "Comments"];
  const title = ["Call Recording Report"];
  // data one column to the left from Cell Number on (the real shifted file)
  const shifted = (disp: string) => [null, null, "04-03-2026 10:00", "04-03-2026 10:01", "1:05", "0:50", "outbound", "+923001234567", "Some Name", disp, 156323, "Huma", "CSR", null, null, "#123456", "04233100001"];
  // an aligned (re-saved) row
  const aligned = (disp: string) => [null, null, "04-03-2026 10:00", "04-03-2026 10:01", "1:05", "0:50", "outbound", "x1", "+923001234567", "Some Name", disp, 156323, "Huma", "CSR", null, "#123456", "04233100001"];
  it("the shifted newest call report is detected and read from the right columns", () => {
    const rows = [title, header, ...Array.from({ length: 12 }, (_, i) => shifted(["Busy", "Answered", "Cancel", "Drop"][i % 4]))];
    const r = detectSmallCallLayout(rows);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.cols).toMatchObject({ layout: "SHIFTED", phone: 7, disp: 9, agent: 11, orderId: 15, firstDataRow: 2 });
    expect(rows[2][r.cols.phone]).toBe("+923001234567");
  });
  it("a re-saved aligned report is detected too", () => {
    const r = detectSmallCallLayout([title, header, ...Array.from({ length: 12 }, () => aligned("Answered"))]);
    expect(r.ok && r.cols.layout).toBe("ALIGNED");
    expect(r.ok && r.cols.phone).toBe(8);
  });
  it("refuses a layout that fits neither", () => {
    const junk = Array.from({ length: 12 }, () => [null, null, "04-03-2026 10:00", "x", "x", "x", "outbound", "x", "x", "x", "x", "x", "x"]);
    expect(detectSmallCallLayout([title, header, ...junk]).ok).toBe(false);
    expect(detectSmallCallLayout([["a", "b"], header, shifted("Busy")]).ok).toBe(false); // no single title row
  });
  it("durations", () => {
    expect(parseDurationSecs("1:05")).toBe(65);
    expect(parseDurationSecs("01:02:03")).toBe(3723);
    expect(parseDurationSecs(42)).toBe(42);
    expect(parseDurationSecs("abc")).toBeNull();
  });
});

describe("rules", () => {
  it("invoice kind", () => {
    expect(invoiceKind("#123456")).toBe("WEBSITE");
    expect(invoiceKind("2026/12345")).toBe("MANUAL");
    expect(invoiceKind("1234")).toBe("OTHER");
  });
  it("a draft blocks contact for 14 days from its own date; it is never a sale", () => {
    expect(draftBlockUntil(new Date("2026-11-05T10:00:00Z"), "2026-11-10", 30, 14)).toBe("2026-11-19");
    expect(draftBlockUntil(new Date("2026-10-27T10:00:00Z"), "2026-11-10", 30, 14)).toBeNull(); // the 14 days are over
    expect(draftBlockUntil(new Date("2026-10-10T10:00:00Z"), "2026-11-10", 30, 14)).toBeNull(); // older than 30 days
    expect(draftBlockUntil(new Date("2026-11-12T10:00:00Z"), "2026-11-10", 30, 14)).toBeNull(); // future
  });
  it("an existing longer pause is kept", () => {
    expect(laterDay("2026-12-01", "2026-11-24")).toBe("2026-12-01");
    expect(laterDay(null, "2026-11-24")).toBe("2026-11-24");
    expect(laterDay("2026-11-01", "2026-11-24")).toBe("2026-11-24");
    expect(laterDay(null, null)).toBeNull();
  });
  it("new customers enter the lists on their expected reorder date", () => {
    const expected = new Date("2026-12-01T00:00:00Z");
    expect(newCustomerNextContact({ expectedReorderDate: expected, lastDeliveredAt: null, firstReorderDays: 30 })).toBe(expected);
    expect(newCustomerNextContact({ expectedReorderDate: null, lastDeliveredAt: new Date("2026-10-01T00:00:00Z"), firstReorderDays: 30 })?.toISOString()).toBe("2026-10-31T00:00:00.000Z");
    expect(newCustomerNextContact({ expectedReorderDate: null, lastDeliveredAt: null, firstReorderDays: 30 })).toBeNull();
  });
  it("due per week for the next 8 weeks", () => {
    const d = (s: string) => new Date(`${s}T10:00:00Z`);
    const out = dueByWeek([d("2026-11-01"), d("2026-11-10"), d("2026-11-16"), d("2026-11-17"), d("2026-12-30"), d("2027-03-01")], "2026-11-10", 8);
    expect(out).toEqual([3, 1, 0, 0, 0, 0, 0, 1]);
  });
  it("stale in-progress orders", () => {
    expect(isStaleInProgress({ state: "SHIPPED", orderDate: new Date("2026-09-01T10:00:00Z") }, "2026-11-10", 45)).toBe(true);
    expect(isStaleInProgress({ state: "SHIPPED", orderDate: new Date("2026-10-01T10:00:00Z") }, "2026-11-10", 45)).toBe(false);
    expect(isStaleInProgress({ state: "DELIVERED", orderDate: new Date("2025-01-01T10:00:00Z") }, "2026-11-10", 45)).toBe(false);
  });
});

describe("near matches", () => {
  const older = (id: string, day: string, total: number, phone: string | null = "+923001111111") => ({ id, phone, day, total });
  const cand = (invoice: string, day: string, total: number, kind: "KEPT" | "DRAFT" | "MERGED" | "CANCELLED" = "KEPT", phone = "+923001111111") => ({ invoice, phone, day, total, kind });
  it("each reason", () => {
    expect(nearReason(older("a", "2026-05-01", 4000), cand("#1", "2026-05-01", 4200), 250)).toBe("SAME_DAY_TOTAL_OFF");
    expect(nearReason(older("a", "2026-05-01", 4000), cand("#1", "2026-05-01", 4300), 250)).toBeNull();
    expect(nearReason(older("a", "2026-05-01", 4000), cand("#1", "2026-05-02", 4000), 250)).toBe("DAYS_APART_SAME_TOTAL");
    expect(nearReason(older("a", "2026-05-01", 4000), cand("#1", "2026-04-29", 3800), 250)).toBe("DAYS_APART_TOTAL_OFF");
    expect(nearReason(older("a", "2026-05-01", 4000), cand("#1", "2026-05-04", 4000), 250)).toBeNull();
    expect(nearReason(older("a", "2026-05-01", 4000), cand("#1", "2026-05-01", 4000, "DRAFT"), 250)).toBe("DRAFT_ROW");
    expect(nearReason(older("a", "2026-05-01", 4000, null), cand("#1", "2026-05-01", 4000), 250)).toBeNull();
    expect(nearReason(older("a", "2026-05-01", 4000), cand("#1", "2026-05-01", 4000, "KEPT", "+923009999999"), 250)).toBeNull();
  });
  it("breaks down and proposes only one-to-one pairs", () => {
    const olders = [older("o1", "2026-05-01", 4000), older("o2", "2026-06-01", 3000), older("o3", "2026-06-01", 3100), older("o4", "2026-07-01", 500), older("o5", "2026-08-01", 900)];
    const cands = [cand("#1", "2026-05-01", 4150), cand("#2", "2026-06-01", 3050), cand("#4", "2026-07-01", 500, "DRAFT"), cand("#5", "2026-08-01", 900, "MERGED")];
    const b = breakdownUnmatched(olders, cands);
    expect(b.counts).toMatchObject({ SAME_DAY_TOTAL_OFF: 3, DRAFT_ROW: 1, MERGED_ROW: 1, NOTHING: 0 });
    expect(b.proposed).toEqual([{ olderId: "o1", invoice: "#1", reason: "SAME_DAY_TOTAL_OFF" }]);
    expect(b.ambiguousNear.sort()).toEqual(["o2", "o3"]); // both want #2: not one-to-one
  });
  it("an exact day-and-total pair that the exact rule refused is named, and is never proposed", () => {
    const b = breakdownUnmatched([older("o1", "2026-05-01", 4000)], [cand("#1", "2026-05-01", 4000)]);
    expect(b.counts.EXACT_BUT_AMBIGUOUS).toBe(1);
    expect(b.proposed).toEqual([]);
  });
  it("nothing when no candidate exists", () => {
    expect(breakdownUnmatched([older("x", "2026-01-01", 100)], []).counts.NOTHING).toBe(1);
  });
});
