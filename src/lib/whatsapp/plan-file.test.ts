import { describe, expect, it } from "vitest";
import { isControlGroup } from "@/lib/whatsapp/control-group";
import { planWhatsappFile, type Candidate } from "@/lib/whatsapp/plan-file";

const c = (id: string, daysOverdue: number, aov = 1000): Candidate => ({ customerId: id, phoneE164: "+923001111111", fullName: id, dueOn: null, daysOverdue, averageOrderValue: aov, lastProduct: null });

describe("planWhatsappFile", () => {
  it("most overdue first, then higher order value, then id", () => {
    const plan = planWhatsappFile([c("b", 5, 100), c("a", 5, 100), c("c", 9, 1), c("d", 5, 500)], { controlPercent: 0, max: 10 });
    expect(plan.items.map((i) => i.candidate.customerId)).toEqual(["c", "d", "a", "b"]);
    expect(plan.items.map((i) => i.position)).toEqual([0, 1, 2, 3]);
  });
  it("the daily limit cuts the list and reports how many were cut", () => {
    const list = Array.from({ length: 10 }, (_, i) => c(`x${i}`, i));
    const plan = planWhatsappFile(list, { controlPercent: 0, max: 4 });
    expect(plan.items).toHaveLength(4);
    expect(plan.cutByLimit).toBe(6);
    expect(plan.considered).toBe(10);
    expect(plan.items[0].candidate.customerId).toBe("x9");
  });
  it("control customers are kept but not counted as messages", () => {
    const list = Array.from({ length: 300 }, (_, i) => c(`k${i}`, 300 - i));
    const plan = planWhatsappFile(list, { controlPercent: 10, max: 300 });
    const expectedControl = list.filter((x) => isControlGroup(x.customerId, 10)).length;
    expect(plan.controlCount).toBe(expectedControl);
    expect(plan.messageCount).toBe(300 - expectedControl);
    expect(plan.items.filter((i) => i.isControl).every((i) => isControlGroup(i.candidate.customerId, 10))).toBe(true);
  });
  it("nothing to send is an empty plan", () => {
    const plan = planWhatsappFile([], { controlPercent: 10, max: 250 });
    expect(plan).toMatchObject({ messageCount: 0, controlCount: 0, considered: 0, cutByLimit: 0 });
  });
  it("does not change the input", () => {
    const list = [c("b", 1), c("a", 2)];
    planWhatsappFile(list, { controlPercent: 0, max: 5 });
    expect(list.map((x) => x.customerId)).toEqual(["b", "a"]);
  });
});
