import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { can } from "@/lib/permissions";

const read = (file: string) => readFileSync(path.join(process.cwd(), file), "utf8");

describe("T-ASSIGN permissions are enforced on the server", () => {
  const actions = read("src/lib/actions/manual-assign.ts");
  const bodies = actions.split("export async function ").slice(1);
  it("every action asks for a permission before it touches the database", () => {
    expect(bodies.length).toBeGreaterThanOrEqual(8);
    for (const b of bodies) {
      const name = b.slice(0, b.indexOf("("));
      const perm = b.indexOf("requirePermission(");
      expect(perm, name).toBeGreaterThan(-1);
      const firstDb = [b.indexOf("prisma."), b.indexOf("assignCustomers("), b.indexOf("moveRemaining("), b.indexOf("topUpAgent("), b.indexOf("returnToPool(")].filter((i) => i > -1);
      expect(perm, name).toBeLessThan(Math.min(...firstDb));
    }
  });
  it("the daily run and the duty switch are Owner and Manager, the override is Owner only", () => {
    expect(read("src/lib/actions/assignment.ts")).toContain('requirePermission("assignments.run")');
    expect(read("src/lib/actions/agents.ts")).toContain('requirePermission("agents.duty")');
    expect(can("MANAGER", "assignments.run")).toBe(true);
    expect(can("MANAGER", "assignments.override")).toBe(false);
    expect(can("OWNER", "assignments.override")).toBe(true);
    expect(can("AGENT", "assignments.manual")).toBe(false);
    expect(can("WHATSAPP_OPERATOR", "assignments.view")).toBe(false);
  });
  it("only the Owner's permission turns the override on", () => {
    expect(actions).toContain('can(session.user.effectiveRole, "assignments.override")');
  });
  it("the CSV exports check the permission, are audited and make spreadsheet formulas harmless", () => {
    const a = read("src/app/api/assignments/export/route.ts");
    const h = read("src/app/api/agents/[id]/export/route.ts");
    expect(a).toContain('hasPermission("assignments.export")');
    expect(a).toContain("ASSIGNMENT_RECORD_EXPORTED");
    expect(h).toContain('hasPermission("agents.export")');
    expect(h).toContain("AGENT_HISTORY_EXPORTED");
    expect(read("src/lib/assign/record-db.ts")).toContain("a cell that starts like a formula");
  });
});

describe("T-ASSIGN never deletes and never changes a customer's owner", () => {
  for (const file of ["src/lib/assign/db.ts", "src/lib/assign/record-db.ts", "src/lib/assign/history-db.ts", "src/lib/actions/manual-assign.ts"]) {
    it(`${file} has no delete`, () => {
      expect(read(file)).not.toMatch(/\.(delete|deleteMany)\(|DELETE FROM|TRUNCATE/);
    });
  }
  it("assigning does not write assignedAgentId", () => {
    expect(read("src/lib/assign/db.ts")).not.toContain("assignedAgentId");
    expect(read("src/lib/actions/manual-assign.ts")).not.toContain("assignedAgentId");
  });
  it("a number leaving an agent is closed with a reason and a time, and every batch is audited", () => {
    const db = read("src/lib/assign/db.ts");
    expect(db).toContain('endReason: "MOVED", endedAt: now');
    expect(db).toContain('endReason: "UNASSIGNED", endedAt: now');
    for (const a of ["ASSIGNMENT_MANUAL", "ASSIGNMENT_MOVED", "TOP_UP_AGENT", "UNASSIGN_CUSTOMER"]) expect(db).toContain(a);
  });
});

describe("the empty queue and the warnings", () => {
  it("the agent page says why it is empty, and the dashboard shows the banner", () => {
    expect(read("src/app/agent/page.tsx")).toContain("explainEmptyQueue(");
    expect(read("src/app/admin/page.tsx")).toContain("<AssignmentBanner");
    expect(read("src/app/admin/assignments/page.tsx")).toContain("<AssignmentBanner");
  });
  it("deactivating asks first and points to On duty; reactivating offers Top up now", () => {
    const c = read("src/components/user-management.tsx");
    expect(c).toContain("window.confirm(");
    expect(c).toContain("On duty");
    expect(c).toContain("<TopUpButton");
    expect(read("src/lib/actions/users.ts")).toContain("topUpAgentId");
    expect(read("src/components/toggle-agent-duty-button.tsx")).toContain("On duty today");
  });
  it("the engine marks its rows and the top-up is for chosen agents only", () => {
    const e = read("src/lib/assignment.ts");
    expect(e).toContain('source: "ENGINE"');
    expect(e).toContain("opts.agentIds");
  });
});
