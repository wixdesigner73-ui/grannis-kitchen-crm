import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// T-TEAM B (docs/GROUND_RULES.md rules 4, 6, 7): the carry-forward switch is Owner-only and acts on exactly what was previewed,
// the numbers of a deactivated agent go back in the same transaction, and nothing is deleted.
const read = (file: string) => readFileSync(path.join(process.cwd(), "src", file), "utf8");

describe("carry forward is guarded and audited", () => {
  const actions = read("lib/actions/carry.ts");
  it("both switch actions are Owner-only (switches.manage) and check it first", () => {
    for (const name of ["turnOnCarryForwardAction", "turnOffCarryForwardAction"]) {
      const body = actions.slice(actions.indexOf(`export async function ${name}`));
      expect(body.indexOf('requirePermission("switches.manage")'), name).toBeGreaterThan(-1);
      expect(body.indexOf('requirePermission("switches.manage")'), name).toBeLessThan(body.indexOf("prisma"));
    }
  });
  it("turning it on refuses when the numbers changed since the preview, and does the release and the switch in one transaction", () => {
    expect(actions).toContain("previewHash");
    expect(actions).toContain("$transaction");
    expect(actions.indexOf("releaseCarried")).toBeGreaterThan(-1);
    expect(actions.indexOf('setSetting("CARRY_FORWARD_MODE", true')).toBeGreaterThan(-1);
  });
  it("the switch is changed through the audited settings store", () => {
    expect(actions).toContain("setSetting(");
  });
});

describe("returning numbers never deletes anything", () => {
  const db = read("lib/team/carry-db.ts");
  it("only cancels assignments (with a reason) and never deletes", () => {
    expect(db).not.toMatch(/\.(delete|deleteMany)\(/);
    expect(db).toContain('status: "CANCELLED"');
    expect(db).toContain("endReason");
  });
  it("writes an audit entry when numbers go back", () => {
    expect(db).toContain("writeAudit");
  });
});

describe("deactivating an agent returns their numbers in the same transaction", () => {
  it.each(["lib/actions/users.ts", "lib/actions/agents.ts"])("%s", (file) => {
    const text = read(file);
    expect(text).toContain("returnAgentNumbers");
    expect(text.indexOf("$transaction")).toBeLessThan(text.indexOf("returnAgentNumbers(tx"));
  });
});

describe("the daily run re-checks carried numbers only when the switch is on", () => {
  // The run is shared by the button and the scheduler (lib/assign/run.ts); both must go through it.
  it("the shared run gates the release on CARRY_FORWARD_MODE and checks before it assigns", () => {
    const text = read("lib/assign/run.ts");
    expect(text).toContain('isSwitchOn("CARRY_FORWARD_MODE", tx)');
    expect(text.indexOf("releaseCarried")).toBeLessThan(text.indexOf("generateDailyAssignments(tx"));
  });
  it("runDailyAssignment (the button) uses the shared run", () => {
    expect(read("lib/actions/assignment.ts")).toContain("runDailyCore(tx, now, session.user.id)");
  });
});
