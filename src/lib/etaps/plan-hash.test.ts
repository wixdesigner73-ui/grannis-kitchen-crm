import { describe, expect, it } from "vitest";
import { planFingerprint, sha256Hex } from "@/lib/etaps/plan-hash";

describe("planFingerprint", () => {
  it("is the same for the same plan, whatever the key order", () => {
    expect(planFingerprint({ a: 1, b: { c: [1, 2], d: "x" } })).toBe(planFingerprint({ b: { d: "x", c: [1, 2] }, a: 1 }));
  });
  it("changes when anything changes", () => {
    const base = planFingerprint({ created: ["#1", "#2"], total: 100 });
    expect(planFingerprint({ created: ["#1", "#2"], total: 101 })).not.toBe(base);
    expect(planFingerprint({ created: ["#2", "#1"], total: 100 })).not.toBe(base);
    expect(planFingerprint({ created: ["#1"], total: 100 })).not.toBe(base);
  });
  it("treats dates by value", () => {
    expect(planFingerprint({ d: new Date("2026-10-16T09:35:00Z") })).toBe(planFingerprint({ d: new Date("2026-10-16T09:35:00Z") }));
    expect(planFingerprint({ d: new Date("2026-10-16T09:35:00Z") })).not.toBe(planFingerprint({ d: new Date("2026-10-16T09:36:00Z") }));
  });
  it("ignores undefined fields", () => {
    expect(planFingerprint({ a: 1, b: undefined })).toBe(planFingerprint({ a: 1 }));
  });
  it("is 64 hex characters", () => {
    expect(planFingerprint({})).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("sha256Hex", () => {
  it("hashes bytes (known value for 'abc')", () => {
    expect(sha256Hex(new TextEncoder().encode("abc"))).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
});
