import { describe, expect, it } from "vitest";
import { controlBucket, isControlGroup } from "@/lib/whatsapp/control-group";

const ids = Array.from({ length: 5000 }, (_, i) => `cust-${i}`);

describe("control group", () => {
  it("a customer always lands in the same bucket (0 to 99)", () => {
    for (const id of ids.slice(0, 200)) {
      expect(controlBucket(id)).toBe(controlBucket(id));
      expect(controlBucket(id)).toBeGreaterThanOrEqual(0);
      expect(controlBucket(id)).toBeLessThan(100);
    }
  });
  it("0 per cent is nobody, and 100 per cent is everybody", () => {
    expect(ids.some((id) => isControlGroup(id, 0))).toBe(false);
    expect(ids.every((id) => isControlGroup(id, 100))).toBe(true);
  });
  it("10 per cent is about a tenth of customers", () => {
    const n = ids.filter((id) => isControlGroup(id, 10)).length;
    expect(n).toBeGreaterThan(400);
    expect(n).toBeLessThan(600);
  });
  it("raising the percentage only adds people, never removes", () => {
    const at10 = ids.filter((id) => isControlGroup(id, 10));
    const at20 = new Set(ids.filter((id) => isControlGroup(id, 20)));
    expect(at10.every((id) => at20.has(id))).toBe(true);
    expect(at20.size).toBeGreaterThan(at10.length);
  });
});
