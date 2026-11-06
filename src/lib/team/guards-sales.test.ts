import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// T-TEAM D (docs/GROUND_RULES.md rules 6 and 7): a sale recorded for an agent is checked on the server, needs a note, credits an
// AGENT account, is saved in one transaction and is audit-logged. Nothing is deleted.
const read = (file: string) => readFileSync(path.join(process.cwd(), "src", file), "utf8");

describe("the screens for recording a sale", () => {
  it.each(["app/admin/sales/page.tsx", "app/admin/sales/new/page.tsx"])("%s exists and is guarded before it reads anything", (file) => {
    expect(existsSync(path.join(process.cwd(), "src", file))).toBe(true);
    const body = read(file).slice(read(file).indexOf("export default async function"));
    expect(body.indexOf('requirePermission("sales.recordForAgent")')).toBeGreaterThan(-1);
    expect(body.indexOf('requirePermission("sales.recordForAgent")')).toBeLessThan(body.indexOf("prisma"));
  });
});

describe("recordSaleForAgentAction", () => {
  const text = read("lib/actions/team-sales.ts");
  const body = text.slice(text.indexOf("export async function recordSaleForAgentAction"));

  it("checks the permission first, before any database access", () => {
    expect(body.indexOf('requirePermission("sales.recordForAgent")')).toBeLessThan(body.indexOf("prisma"));
  });
  it("needs a note and only credits an agent account", () => {
    expect(body).toContain("checkSaleNote");
    expect(body).toContain('agent.role !== "AGENT"');
  });
  it("refuses an identical sale pressed twice", () => {
    expect(body).toContain("isDuplicateSale");
  });
  it("saves the order, the call log (with who recorded it) and the audit entry in one transaction", () => {
    const tx = body.slice(body.indexOf("$transaction"));
    expect(tx).toContain("order.create");
    expect(tx).toContain("recordedById: session.user.id");
    expect(tx).toContain("SALE_RECORDED_BY_MANAGER");
  });
  it("never deletes anything", () => {
    expect(body).not.toMatch(/\.(delete|deleteMany)\(/);
  });
  it("does not count as a call: the attempt count and last call date are left alone", () => {
    const update = body.slice(body.indexOf("tx.customer.update"), body.indexOf("recomputeCustomerScore"));
    expect(update.length).toBeGreaterThan(0);
    expect(update).not.toContain("lastCallDate");
    expect(update).not.toContain("attemptCount");
  });
});

describe("the Owner's customer screen", () => {
  it("offers the link only on the admin page, not the agent's", () => {
    expect(read("app/admin/customers/[id]/page.tsx")).toContain("recordSaleHref");
    expect(read("app/agent/customers/[id]/page.tsx")).not.toContain("recordSaleHref");
  });
});
