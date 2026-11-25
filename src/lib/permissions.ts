// Roles and permissions (docs/REQUIREMENTS.md section 8, docs/PLAN.md section 8).
//
// Pure module: no database, no framework, so the proxy, the server code and the
// tests all use the same rules. Every permission is ENFORCED ON THE SERVER by
// requirePermission() / requireRole() in src/lib/dal.ts; hiding a button is
// never the protection.

import type { Role } from "@/generated/prisma/enums";

export type EffectiveRole = "OWNER" | "MANAGER" | "AGENT" | "WHATSAPP_OPERATOR";

export const EFFECTIVE_ROLES: readonly EffectiveRole[] = ["OWNER", "MANAGER", "AGENT", "WHATSAPP_OPERATOR"];

// The database may still hold ADMIN (the role of the accounts that existed
// before the four-role model). ADMIN is the Owner, in code, with no data change.
export function effectiveRole(role: Role | EffectiveRole): EffectiveRole {
  return role === "ADMIN" ? "OWNER" : role;
}

export const ROLE_LABELS: Record<EffectiveRole, string> = {
  OWNER: "Owner",
  MANAGER: "Manager",
  AGENT: "Agent",
  WHATSAPP_OPERATOR: "WhatsApp operator",
};

const O: EffectiveRole = "OWNER";
const M: EffectiveRole = "MANAGER";
const A: EffectiveRole = "AGENT";
const W: EffectiveRole = "WHATSAPP_OPERATOR";

// The matrix of docs/PLAN.md section 8.2. "Own" rows (an agent's own customers,
// own numbers) are the permission; the row scoping itself comes with T4b.
export const PERMISSIONS = {
  // everybody
  "account.changeOwnPassword": [O, M, A, W],

  // people
  "users.view": [O, M],
  "users.create": [O, M], // which roles: see creatableRoles()
  "users.resetPassword": [O, M], // which users: see canManageUser()
  "users.deactivate": [O, M],

  // areas
  "admin.area": [O, M],
  "legacyAdmin.area": [O], // the screens that existed before the four roles; opened up screen by screen in T4b
  "whatsapp.dashboard": [O, M, W],
  "whatsapp.markSent": [O, M, W],
  "whatsapp.generateFile": [O, M, W],
  "whatsapp.exclusions": [O, M], // regular-customer lists that are never messaged (until ownership, T12)

  // etaps reports and mappings
  "reports.upload": [O, M],
  "reports.history": [O, M],
  "etapsUsers.map": [O, M],
  "mappings.manage": [O, M], // test phones, status words, report column mapping

  // customers
  "customers.viewAll": [O, M],
  "customers.viewOwn": [A],
  "customers.edit": [O, M, A],
  "customers.fixPhones": [O, M],
  "customers.export": [O, M], // agents have no export (requirements 7B)

  // ownership and lists
  "ownership.bulkUpload": [O, M],
  "ownership.manage": [O, M],
  "lists.run": [O, M],

  // calling
  "calls.workspace": [A],
  "calls.phoneSearch": [O, M, A],
  "eligibility.explain": [O, M, A],

  // stop list
  "stoplist.addViaDisposition": [A],
  "stoplist.addWhatsappStop": [W],
  "stoplist.view": [O, M],
  "stoplist.add": [O, M], // an agent adds only through a disposition; the WhatsApp operator only a STOP reply
  "stoplist.clear": [O, M],
  "stoplist.download": [O, M],

  // sales
  "pendingSales.all": [O, M],
  "pendingSales.own": [A],
  "salesLists.view": [O, M],
  "commission.view": [O, M],
  "commission.own": [A],

  // settings and calendar
  "settings.rules": [O, M],
  "calendar.edit": [O, M],
  "calendar.viewOwn": [A, W],
  "audit.view": [O, M],
  "campaigns.manage": [O, M],

  // team requests (T-TEAM): the dashboard, all agents' callbacks, the blacklisted list, and a sale recorded for an agent
  "dashboard.view": [O, M],
  "callbacks.viewAll": [O, M],
  "blacklist.view": [O, M],
  "sales.recordForAgent": [O, M],

  // correcting a call logged with the wrong disposition, and the Call Activity list it is done from (T-CORRECT)
  "callActivity.view": [O, M],
  "calls.correct": [O, M],

  // assignments and agent history (T-ASSIGN). The Owner alone may override a refusal (never the Stop list or an invalid phone).
  "assignments.view": [O, M], // Daily Assignments, the assigned-numbers record
  "assignments.run": [O, M], // the daily run and the top-up of one agent
  "assignments.manual": [O, M], // assign one number, a list, or move the remaining numbers to another agent
  "assignments.override": [O],
  "assignments.export": [O, M],
  "agents.history": [O, M], // any agent's full record, current or deactivated
  "agents.export": [O, M],
  "agents.duty": [O, M], // On duty / Off duty for the day, and "Top up now"

  // capacity
  "capacity.view": [O, M],
  "hrReport.export": [O, M],

  // OWNER ONLY (requirements 5.4, 6A, 8): the Manager must never see or edit these
  "costSettings.view": [O],
  "costSettings.edit": [O],
  "switches.manage": [O], // the switches that turn the new behaviour on, one at a time (docs/PLAN.md 13.6)
  "reports.forceWindow": [O], // accept a report whose days are not the expected ones, with a written reason (T8)
  "capacity.costBenefit": [O],
  "shopify.manage": [O],
  "emailIntake.manage": [O],
} as const satisfies Record<string, readonly EffectiveRole[]>;

export type Permission = keyof typeof PERMISSIONS;

export function can(role: Role | EffectiveRole, permission: Permission): boolean {
  return (PERMISSIONS[permission] as readonly EffectiveRole[]).includes(effectiveRole(role));
}

// ---- managing other people's accounts -------------------------------------------------

// Which roles an actor may create. Creating another Owner is deliberately not possible.
export function creatableRoles(actor: Role | EffectiveRole): EffectiveRole[] {
  switch (effectiveRole(actor)) {
    case "OWNER":
      return ["MANAGER", "AGENT", "WHATSAPP_OPERATOR"];
    case "MANAGER":
      return ["AGENT", "WHATSAPP_OPERATOR"];
    default:
      return [];
  }
}

// May the actor reset the password of / deactivate / reactivate this account?
// The Owner: anyone except an Owner account. The Manager: Agents and WhatsApp
// operators only. Never one's own account (that is "change password").
export function canManageUser(actor: Role | EffectiveRole, target: Role | EffectiveRole): boolean {
  const targetRole = effectiveRole(target);
  if (targetRole === "OWNER") return false;
  return creatableRoles(actor).includes(targetRole);
}

// ---- where each role lives ------------------------------------------------------------------

export function homePathFor(role: Role | EffectiveRole): string {
  switch (effectiveRole(role)) {
    case "OWNER":
    case "MANAGER":
      return "/admin";
    case "WHATSAPP_OPERATOR":
      return "/whatsapp";
    default:
      return "/agent";
  }
}

// The route rule shared by the proxy (an optimistic early redirect from the cookie
// only) and the tests. The real checks are in the layouts, pages and actions.
export function routeDecision(role: Role | EffectiveRole, pathname: string): { allow: true } | { redirect: string } {
  const r = effectiveRole(role);
  const under = (prefix: string) => pathname === prefix || pathname.startsWith(prefix + "/");

  let allowed: readonly EffectiveRole[] | null = null;
  if (under("/admin")) allowed = [O, M];
  else if (under("/agent")) allowed = [A, O];
  else if (under("/whatsapp")) allowed = [W, O, M];

  if (allowed && !allowed.includes(r)) return { redirect: homePathFor(r) };
  return { allow: true };
}
