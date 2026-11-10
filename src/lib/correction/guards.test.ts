import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// T-CORRECT (docs/GROUND_RULES.md rules 6 and 7): a correction is checked on the server, saved in one transaction, audited, and
// never deletes anything. A voided order must be left out of every place that adds up orders.
const read = (file: string) => readFileSync(path.join(process.cwd(), "src", file), "utf8");

describe("correctCallDispositionAction", () => {
  const text = read("lib/actions/correction.ts");
  const body = text.slice(text.indexOf("export async function correctCallDispositionAction"));

  it("checks the permission first, before any database access", () => {
    expect(body.indexOf('requirePermission("calls.correct")')).toBeGreaterThan(-1);
    expect(body.indexOf('requirePermission("calls.correct")')).toBeLessThan(body.indexOf("prisma"));
  });
  it("saves everything in one transaction and writes the audit entries", () => {
    const tx = body.slice(body.indexOf("$transaction"));
    expect(tx).toContain("CALL_DISPOSITION_CORRECTED");
    expect(tx).toContain("ORDER_VOIDED");
    expect(tx).toContain("originalOutcomeKey");
    expect(tx).toContain("correctedById: session.user.id");
  });
  it("voids an order (voidedAt, voidedById, voidReason) and never deletes anything", () => {
    expect(body).toContain("voidedAt: now, voidedById: session.user.id, voidReason");
    expect(body).not.toMatch(/\.(delete|deleteMany)\(/);
  });
  it("cancels a callback by marking it, not deleting it", () => {
    expect(body).toContain("cancelledAt: now");
  });
  it("only sends the user back to a screen inside the admin area", () => {
    expect(text).toContain('v.startsWith("/admin")');
  });
  it("corrected-to-Ordered goes through Record a sale, credited to the call's agent", () => {
    const sales = read("lib/actions/team-sales.ts");
    expect(text).toContain("/admin/sales/new?customer=");
    expect(sales).toContain("correctCall.agentId");
    expect(sales).toContain("CALL_DISPOSITION_CORRECTED");
  });
});

describe("the screens that show or correct calls", () => {
  it("Call Activity is for the Owner and Manager (callActivity.view)", () => {
    const page = read("app/admin/reports/calls/page.tsx");
    expect(page).toContain('requirePermission("callActivity.view")');
    expect(page).not.toContain('requirePermission("legacyAdmin.area")');
  });
  it.each([
    "app/admin/reports/calls/page.tsx",
    "app/admin/sales/page.tsx",
    "app/admin/callbacks/page.tsx",
    "app/admin/page.tsx",
    "components/customer-profile-view.tsx",
  ])("%s offers Correct disposition and shows the correction marks", (file) => {
    expect(existsSync(path.join(process.cwd(), "src", file))).toBe(true);
    expect(read(file)).toContain("CorrectDispositionForm");
  });
  it("the customer page only offers the correction where it was asked for (the Owner's screen, not the agent's)", () => {
    expect(read("app/admin/customers/[id]/page.tsx")).toContain("correctReturnTo");
    expect(read("app/agent/customers/[id]/page.tsx")).not.toContain("correctReturnTo");
  });
});

describe("a voided order is left out of every total", () => {
  it.each([
    "lib/customer-aggregates.ts",
    "lib/etaps/customer-totals.ts",
    "lib/eligibility/load.ts",
    "lib/whatsapp/db.ts",
    "lib/campaign-metrics.ts",
    "lib/dashboard-metrics.ts",
    "lib/team/sales-db.ts",
    "app/admin/reports/page.tsx",
    "app/agent/analytics/page.tsx",
    "app/agent/page.tsx",
  ])("%s filters on voidedAt", (file) => {
    expect(read(file)).toContain("voidedAt");
  });
  it("the revenue queries no longer count a call just because it has an order", () => {
    for (const file of ["lib/dashboard-metrics.ts", "lib/team/sales-db.ts", "app/agent/analytics/page.tsx"]) {
      expect(read(file), file).not.toContain("resultingOrderId: { not: null }");
    }
  });
});
