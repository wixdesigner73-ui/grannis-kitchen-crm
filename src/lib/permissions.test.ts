import { describe, expect, it } from "vitest";
import {
  EFFECTIVE_ROLES,
  PERMISSIONS,
  ROLE_LABELS,
  can,
  canManageUser,
  creatableRoles,
  effectiveRole,
  homePathFor,
  routeDecision,
  type EffectiveRole,
  type Permission,
} from "@/lib/permissions";

const permissions = Object.keys(PERMISSIONS) as Permission[];
const rolesWith = (permission: Permission) => EFFECTIVE_ROLES.filter((role) => can(role, permission));

describe("effectiveRole: ADMIN is the Owner in code", () => {
  it("maps ADMIN to OWNER and leaves the other roles alone", () => {
    expect(effectiveRole("ADMIN")).toBe("OWNER");
    expect(effectiveRole("OWNER")).toBe("OWNER");
    expect(effectiveRole("MANAGER")).toBe("MANAGER");
    expect(effectiveRole("AGENT")).toBe("AGENT");
    expect(effectiveRole("WHATSAPP_OPERATOR")).toBe("WHATSAPP_OPERATOR");
  });

  it("an ADMIN account has exactly the permissions of an OWNER", () => {
    for (const permission of permissions) expect(can("ADMIN", permission)).toBe(can("OWNER", permission));
  });

  it("every role has a label", () => {
    for (const role of EFFECTIVE_ROLES) expect(ROLE_LABELS[role]).toBeTruthy();
  });
});

describe("the permission matrix (docs/PLAN.md 8.2)", () => {
  it("every permission is granted to at least one role", () => {
    for (const permission of permissions) expect(rolesWith(permission).length).toBeGreaterThan(0);
  });

  it("the Owner has every permission except the ones that belong to other roles' own work", () => {
    const ownerLacks = permissions.filter((p) => !can("OWNER", p));
    expect(ownerLacks.sort()).toEqual(
      ["calendar.viewOwn", "calls.workspace", "commission.own", "customers.viewOwn", "pendingSales.own", "stoplist.addViaDisposition", "stoplist.addWhatsappStop"].sort()
    );
  });

  it("OWNER-ONLY settings and views are invisible to the Manager and everyone else", () => {
    for (const permission of ["costSettings.view", "costSettings.edit", "switches.manage", "reports.forceWindow", "capacity.costBenefit", "shopify.manage", "emailIntake.manage"] as Permission[]) {
      expect(rolesWith(permission)).toEqual(["OWNER"]);
      expect(can("MANAGER", permission)).toBe(false);
      expect(can("ADMIN", permission)).toBe(true); // ADMIN is the Owner
    }
  });

  it("the Manager does everything operational the requirements give them", () => {
    for (const permission of [
      "reports.upload", "etapsUsers.map", "stoplist.view", "stoplist.clear", "stoplist.download", "ownership.bulkUpload",
      "calendar.edit", "settings.rules", "capacity.view", "hrReport.export", "users.create", "whatsapp.dashboard",
    ] as Permission[]) {
      expect(can("MANAGER", permission)).toBe(true);
    }
  });

  it("agents cannot see or download the Stop list, upload reports, export, or manage people", () => {
    for (const permission of [
      "stoplist.view", "stoplist.clear", "stoplist.download", "reports.upload", "customers.export", "users.view",
      "users.create", "ownership.manage", "audit.view", "settings.rules", "capacity.view",
    ] as Permission[]) {
      expect(can("AGENT", permission)).toBe(false);
    }
  });

  it("an agent can use the call workspace, search by phone, and add to the Stop list only through a disposition", () => {
    expect(can("AGENT", "calls.workspace")).toBe(true);
    expect(can("AGENT", "calls.phoneSearch")).toBe(true);
    expect(can("AGENT", "stoplist.addViaDisposition")).toBe(true);
    expect(can("MANAGER", "calls.workspace")).toBe(false);
  });

  it("the WhatsApp operator has the WhatsApp area and one narrow Stop-list permission, and nothing else sensitive", () => {
    expect(permissions.filter((p) => can("WHATSAPP_OPERATOR", p)).sort()).toEqual(
      ["account.changeOwnPassword", "calendar.viewOwn", "stoplist.addWhatsappStop", "whatsapp.dashboard", "whatsapp.generateFile", "whatsapp.markSent"].sort()
    );
  });

  it("the team-request screens (dashboard, all callbacks, blacklist, recording a sale for an agent) are for the Owner and Manager only", () => {
    for (const permission of ["dashboard.view", "callbacks.viewAll", "blacklist.view", "sales.recordForAgent", "callActivity.view", "calls.correct", "assignments.view", "assignments.run", "assignments.manual", "assignments.export", "agents.history", "agents.export", "agents.duty"] as Permission[]) {
      expect(rolesWith(permission).sort(), permission).toEqual(["MANAGER", "OWNER"]);
      expect(can("AGENT", permission)).toBe(false);
      expect(can("WHATSAPP_OPERATOR", permission)).toBe(false);
    }
  });

  it("every role may change their own password", () => {
    for (const role of EFFECTIVE_ROLES) expect(can(role, "account.changeOwnPassword")).toBe(true);
  });
});

describe("creating and managing accounts", () => {
  it("the Owner can create Managers, Agents and WhatsApp operators, but not another Owner", () => {
    expect(creatableRoles("OWNER")).toEqual(["MANAGER", "AGENT", "WHATSAPP_OPERATOR"]);
    expect(creatableRoles("ADMIN")).toEqual(["MANAGER", "AGENT", "WHATSAPP_OPERATOR"]);
  });

  it("the Manager can create Agents and WhatsApp operators only", () => {
    expect(creatableRoles("MANAGER")).toEqual(["AGENT", "WHATSAPP_OPERATOR"]);
  });

  it("agents and operators create nobody", () => {
    expect(creatableRoles("AGENT")).toEqual([]);
    expect(creatableRoles("WHATSAPP_OPERATOR")).toEqual([]);
  });

  it("canManageUser follows the same rule", () => {
    const targets: EffectiveRole[] = ["OWNER", "MANAGER", "AGENT", "WHATSAPP_OPERATOR"];
    const result = (actor: EffectiveRole) => targets.filter((t) => canManageUser(actor, t));
    expect(result("OWNER")).toEqual(["MANAGER", "AGENT", "WHATSAPP_OPERATOR"]);
    expect(result("MANAGER")).toEqual(["AGENT", "WHATSAPP_OPERATOR"]);
    expect(result("AGENT")).toEqual([]);
    expect(result("WHATSAPP_OPERATOR")).toEqual([]);
  });

  it("nobody can manage an Owner or ADMIN account (not even the Owner, through this path)", () => {
    for (const actor of ["OWNER", "ADMIN", "MANAGER", "AGENT", "WHATSAPP_OPERATOR"] as const) {
      expect(canManageUser(actor, "OWNER")).toBe(false);
      expect(canManageUser(actor, "ADMIN")).toBe(false);
    }
  });

  it("the permissions agree with the rules (no one can create users without the permission)", () => {
    for (const role of EFFECTIVE_ROLES) {
      if (creatableRoles(role).length > 0) expect(can(role, "users.create")).toBe(true);
      if (!can(role, "users.create")) expect(creatableRoles(role)).toEqual([]);
    }
  });
});

describe("homePathFor and routeDecision", () => {
  it("each role has its own home", () => {
    expect(homePathFor("OWNER")).toBe("/admin");
    expect(homePathFor("ADMIN")).toBe("/admin");
    expect(homePathFor("MANAGER")).toBe("/admin");
    expect(homePathFor("AGENT")).toBe("/agent");
    expect(homePathFor("WHATSAPP_OPERATOR")).toBe("/whatsapp");
  });

  it.each([
    ["OWNER", "/admin", true],
    ["ADMIN", "/admin/customers", true],
    ["MANAGER", "/admin/users", true],
    ["AGENT", "/admin", "/agent"],
    ["AGENT", "/admin/settings", "/agent"],
    ["WHATSAPP_OPERATOR", "/admin", "/whatsapp"],
    ["AGENT", "/agent", true],
    ["AGENT", "/agent/callbacks", true],
    ["OWNER", "/agent", true], // the Owner may look at the agent screens (as today)
    ["ADMIN", "/agent/customers/abc", true],
    ["MANAGER", "/agent", "/admin"],
    ["WHATSAPP_OPERATOR", "/agent", "/whatsapp"],
    ["WHATSAPP_OPERATOR", "/whatsapp", true],
    ["OWNER", "/whatsapp", true],
    ["MANAGER", "/whatsapp", true],
    ["AGENT", "/whatsapp", "/agent"],
    ["AGENT", "/account/password", true],
    ["WHATSAPP_OPERATOR", "/account/password", true],
    ["MANAGER", "/login", true],
    ["AGENT", "/", true],
  ] as const)("%s opening %s -> %s", (role, path, expected) => {
    const decision = routeDecision(role, path);
    if (expected === true) expect(decision).toEqual({ allow: true });
    else expect(decision).toEqual({ redirect: expected });
  });

  it("does not treat a look-alike path as the protected area", () => {
    expect(routeDecision("AGENT", "/administrator")).toEqual({ allow: true });
    expect(routeDecision("AGENT", "/agents-guide")).toEqual({ allow: true });
  });

  it("a redirect never points at a place the same role is refused (no redirect loops)", () => {
    const paths = ["/admin", "/admin/customers", "/agent", "/agent/callbacks", "/whatsapp"];
    for (const role of EFFECTIVE_ROLES) {
      for (const path of paths) {
        const decision = routeDecision(role, path);
        if ("redirect" in decision) expect(routeDecision(role, decision.redirect)).toEqual({ allow: true });
      }
    }
  });
});
