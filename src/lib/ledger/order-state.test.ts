import { describe, expect, it } from "vitest";
import { instantFromKarachi } from "@/lib/time";
import {
  ageInDays,
  isFinalState,
  isSettledForReorderTiming,
  mapStatusWord,
  needsManagerCheck,
  normaliseStatusWord,
} from "@/lib/ledger/order-state";

const at = (key: string, minute = 600) => instantFromKarachi(key, minute);

describe("status words", () => {
  it.each([
    ["Received", "OPEN"],
    ["On Hold", "OPEN"],
    ["Shipped", "SHIPPED"],
    ["Delivered", "DELIVERED"],
    ["Returned", "RETURNED"],
    ["Cancelled", "CANCELLED"],
  ])("%s maps to %s", (word, state) => {
    const result = mapStatusWord(word);
    expect(result.state).toBe(state);
    expect(result.known).toBe(true);
  });

  it("ignores case and extra spaces", () => {
    expect(mapStatusWord("  on   HOLD ").state).toBe("OPEN");
    expect(normaliseStatusWord("  Out  For Delivery ")).toBe("out for delivery");
  });

  it("never guesses: an unknown word is UNMAPPED", () => {
    const result = mapStatusWord("Out For Delivery");
    expect(result).toEqual({ state: "UNMAPPED", known: false, word: "out for delivery" });
  });

  it("blank, null and non-text are UNMAPPED", () => {
    expect(mapStatusWord("").state).toBe("UNMAPPED");
    expect(mapStatusWord(null).state).toBe("UNMAPPED");
    expect(mapStatusWord(42).state).toBe("UNMAPPED");
  });

  it("does not treat object prototype names as words", () => {
    expect(mapStatusWord("constructor").known).toBe(false);
    expect(mapStatusWord("toString").known).toBe(false);
  });

  it("uses a custom map from the manager's table", () => {
    expect(mapStatusWord("Dispatched", { dispatched: "SHIPPED" }).state).toBe("SHIPPED");
  });
});

describe("final states", () => {
  it("delivered, returned and cancelled are final", () => {
    expect(isFinalState("DELIVERED")).toBe(true);
    expect(isFinalState("RETURNED")).toBe(true);
    expect(isFinalState("CANCELLED")).toBe(true);
  });
  it("open, shipped and unmapped are not", () => {
    expect(isFinalState("OPEN")).toBe(false);
    expect(isFinalState("SHIPPED")).toBe(false);
    expect(isFinalState("UNMAPPED")).toBe(false);
  });
});

describe("ageInDays", () => {
  it("is 0 on the same Karachi day", () => {
    expect(ageInDays(at("2026-11-01", 5), at("2026-11-01", 1400))).toBe(0);
  });
  it("counts calendar days, not 24-hour blocks", () => {
    expect(ageInDays(at("2026-11-01", 1430), at("2026-11-02", 10))).toBe(1);
  });
  it("is never negative", () => {
    expect(ageInDays(at("2026-11-05"), at("2026-11-01"))).toBe(0);
  });
});

describe("isSettledForReorderTiming", () => {
  const now = at("2026-11-30");
  it("the default needs BOTH a final status and 17 days of age", () => {
    expect(isSettledForReorderTiming({ state: "DELIVERED", orderDate: at("2026-11-29") }, now)).toBe(false);
    expect(isSettledForReorderTiming({ state: "DELIVERED", orderDate: at("2026-11-13") }, now)).toBe(true);
    expect(isSettledForReorderTiming({ state: "DELIVERED", orderDate: at("2026-11-14") }, now)).toBe(false);
    expect(isSettledForReorderTiming({ state: "OPEN", orderDate: at("2026-11-01") }, now)).toBe(false);
    expect(isSettledForReorderTiming({ state: "UNMAPPED", orderDate: at("2026-11-01") }, now)).toBe(false);
  });
  it("OR mode (the other wording) settles on final or on age", () => {
    const opts = { mode: "FINAL_OR_BUFFER" as const };
    expect(isSettledForReorderTiming({ state: "DELIVERED", orderDate: at("2026-11-29") }, now, opts)).toBe(true);
    expect(isSettledForReorderTiming({ state: "OPEN", orderDate: at("2026-11-13") }, now, opts)).toBe(true);
    expect(isSettledForReorderTiming({ state: "OPEN", orderDate: at("2026-11-14") }, now, opts)).toBe(false);
  });
  it("counts the age from the real delivery date when there is one", () => {
    const order = { state: "DELIVERED" as const, orderDate: at("2026-10-01"), deliveredAt: at("2026-11-25") };
    expect(isSettledForReorderTiming(order, now)).toBe(false);
  });
  it("the buffer length is a parameter", () => {
    expect(isSettledForReorderTiming({ state: "DELIVERED", orderDate: at("2026-11-23") }, now, { bufferDays: 5 })).toBe(true);
    expect(isSettledForReorderTiming({ state: "SHIPPED", orderDate: at("2026-11-23") }, now, { bufferDays: 5 })).toBe(false);
  });
});

describe("needsManagerCheck", () => {
  const now = at("2026-11-30");
  it("flags a non-final order of 14 days or more", () => {
    expect(needsManagerCheck({ state: "SHIPPED", orderDate: at("2026-11-16") }, now)).toBe(true);
    expect(needsManagerCheck({ state: "SHIPPED", orderDate: at("2026-11-17") }, now)).toBe(false);
  });
  it("never flags a final order", () => {
    expect(needsManagerCheck({ state: "DELIVERED", orderDate: at("2026-09-01") }, now)).toBe(false);
  });
  it("flags an old UNMAPPED order", () => {
    expect(needsManagerCheck({ state: "UNMAPPED", orderDate: at("2026-10-01") }, now)).toBe(true);
  });
  it("the alert days are a parameter", () => {
    expect(needsManagerCheck({ state: "OPEN", orderDate: at("2026-11-25") }, now, 5)).toBe(true);
  });
});
