import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { GROUP_ORDER, GROUP_OF, buildNav, isActive, type NavLink } from "@/lib/nav-groups";

const L = (href: string, label = href): NavLink => ({ href, label });

describe("buildNav", () => {
  it("keeps Dashboard on its own and groups the rest in a fixed order", () => {
    const nav = buildNav([L("/admin", "Dashboard"), L("/admin/users"), L("/admin/customers"), L("/admin/assignments"), L("/admin/sales")]);
    expect(nav.map((i) => (i.kind === "link" ? i.link.label : i.label))).toEqual(["Dashboard", "Sales", "Calls", "Customers", "Settings"]);
  });
  it("hides a group with no links (a Manager sees fewer menus)", () => {
    const nav = buildNav([L("/admin"), L("/admin/callbacks")]);
    expect(nav.filter((i) => i.kind === "group")).toHaveLength(1);
  });
  it("an agent's three links stay standalone", () => {
    const nav = buildNav([L("/agent"), L("/agent/callbacks"), L("/agent/analytics")]);
    expect(nav.every((i) => i.kind === "link")).toBe(true);
  });
  it("never drops a link it does not know: it stays visible as a standalone link", () => {
    const nav = buildNav([L("/admin/brand-new-page")]);
    expect(nav).toEqual([{ kind: "link", link: L("/admin/brand-new-page") }]);
  });
  it("keeps the order inside a group", () => {
    const nav = buildNav([L("/admin/callbacks"), L("/admin/assignments")]);
    const g = nav[0];
    expect(g.kind === "group" && g.links.map((l) => l.href)).toEqual(["/admin/callbacks", "/admin/assignments"]);
  });
});

describe("every link in the app shell has a menu", () => {
  it("each href in app-shell.tsx is a standalone link or is in GROUP_OF", () => {
    const src = readFileSync(join(process.cwd(), "src/components/app-shell.tsx"), "utf8");
    const hrefs = [...src.matchAll(/href: "([^"]+)"/g)].map((m) => m[1]);
    expect(hrefs.length).toBeGreaterThan(15);
    const standalone = new Set(["/admin", "/agent", "/agent/callbacks", "/agent/analytics"]);
    const missing = hrefs.filter((h) => !standalone.has(h) && !GROUP_OF[h]);
    expect(missing).toEqual([]);
  });
  it("only known group names are used", () => {
    for (const g of Object.values(GROUP_OF)) expect(GROUP_ORDER).toContain(g);
  });
});

describe("isActive", () => {
  const all = ["/admin/reports", "/admin/reports/calls", "/admin/agents"];
  it("marks the longest matching link only", () => {
    expect(isActive("/admin/reports/calls", "/admin/reports/calls", all)).toBe(true);
    expect(isActive("/admin/reports/calls", "/admin/reports", all)).toBe(false);
    expect(isActive("/admin/reports/other", "/admin/reports", all)).toBe(true);
  });
  it("does not match a longer name that only shares a prefix", () => {
    expect(isActive("/admin/agents-old", "/admin/agents", all)).toBe(false);
  });
});
