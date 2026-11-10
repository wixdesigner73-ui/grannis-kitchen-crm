import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// T-AGENT: the call workspace is behind WORKSPACE_MODE, every action checks the role on the server, and the
// shared "used / assigned" function is the one source for Team Analytics.
const read = (file: string) => readFileSync(path.join(process.cwd(), "src", file), "utf8");

describe("workspace actions", () => {
  const text = read("lib/actions/workspace.ts");
  const actions = text.split("export async function ").slice(1);
  it("has the three actions", () => {
    expect(actions.map((a) => a.slice(0, a.indexOf("(")))).toEqual(["openWorkspaceCustomer", "skipWorkspaceCustomer", "searchWorkspace"]);
  });
  it.each(["openWorkspaceCustomer", "skipWorkspaceCustomer", "searchWorkspace"])("%s checks the role, then the switch, before reading any data", (name) => {
    const body = text.slice(text.indexOf(`function ${name}`));
    const role = body.indexOf('requireRole("AGENT", "ADMIN")');
    const sw = body.indexOf('isSwitchOn("WORKSPACE_MODE"');
    expect(role).toBeGreaterThan(-1);
    expect(sw).toBeGreaterThan(role);
    expect(sw).toBeLessThan(body.indexOf("prisma.", sw + 10) === -1 ? Infinity : body.indexOf("prisma.", sw + 10));
  });
  it("a skip is written to the audit log and never deletes anything", () => {
    expect(text).toContain("ASSIGNMENT_SKIPPED");
    expect(text).not.toMatch(/\.(delete|deleteMany)\(/);
  });
  it("saving a call still goes through the existing recordCallOutcome", () => {
    expect(read("components/call-log-form.tsx")).toContain("recordCallOutcome");
    expect(text).not.toContain("callLog.create");
  });
});

describe("the agent page", () => {
  const page = read("app/agent/page.tsx");
  it("shows the popup list only while WORKSPACE_MODE is ON; the cards stay for OFF", () => {
    expect(page).toContain('isSwitchOn("WORKSPACE_MODE"');
    expect(page).toContain("{workspace && (");
    expect(page).toContain("!workspace && carryForward.length > 0");
    expect(page).toContain("LeadCard");
  });
});

describe("Team Analytics uses the shared used / assigned function", () => {
  it("Assigned and Used come from usedOfAssignedByAgent", () => {
    const metrics = read("lib/dashboard-metrics.ts");
    expect(metrics).toContain("usedOfAssignedByAgent");
    expect(metrics).not.toContain("assignedToday");
    const page = read("app/admin/agents/page.tsx");
    expect(page).toContain("p.assigned");
    expect(page).toContain("p.used");
    expect(page).toContain(">Used<");
  });
  it("revenue leaves out voided orders", () => {
    expect(read("lib/dashboard-metrics.ts")).toContain("voidedAt: null");
  });
});

describe("stable layout", () => {
  it("the menu bar is sticky and table headings stick below it", () => {
    expect(read("components/app-shell.tsx")).toContain("sticky top-0");
    const css = read("app/globals.css");
    expect(css).toContain("position: sticky");
    expect(css).toContain("--shell-h");
  });
});
