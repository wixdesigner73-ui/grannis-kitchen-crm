import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// A static safety net (docs/GROUND_RULES.md rule 6): every permission check is enforced
// on the server. These tests read the source files and FAIL THE BUILD if a server
// action, an admin page or a route handler is added without a check, so a new screen
// can never be quietly open to everyone.

const SRC = path.join(process.cwd(), "src");
const GUARD_CALL = /\b(requireRole|requireSession|requirePermission|hasPermission)\(/;

function walk(dir: string, predicate: (file: string) => boolean): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walk(full, predicate));
    else if (predicate(full)) out.push(full);
  }
  return out;
}

const rel = (file: string) => path.relative(SRC, file).split(path.sep).join("/");
const read = (file: string) => readFileSync(file, "utf8");

// The names of exported async functions in `text` whose body has no guard call.
function unguardedActions(text: string, skip: (name: string) => boolean = () => false): string[] {
  const matches = [...text.matchAll(/export async function (\w+)\(/g)];
  const missing: string[] = [];
  matches.forEach((match, index) => {
    const name = match[1];
    if (skip(name)) return;
    const start = match.index!;
    const end = index + 1 < matches.length ? matches[index + 1].index! : text.length;
    if (!GUARD_CALL.test(text.slice(start, end))) missing.push(name);
  });
  return missing;
}

describe("the scanner itself (so these guards cannot silently stop working)", () => {
  it("accepts guarded actions", () => {
    const text = `export async function a() { await requireRole("ADMIN"); }\nexport async function b() { const s = await requirePermission("users.view"); }`;
    expect(unguardedActions(text)).toEqual([]);
  });

  it("catches an action with no guard, wherever it sits in the file", () => {
    const text = [
      `export async function first() { await requireRole("ADMIN"); }`,
      `export async function forgotten() { await prisma.user.deleteMany(); }`,
      `export async function last() { await requireSession(); }`,
    ].join("\n");
    expect(unguardedActions(text)).toEqual(["forgotten"]);
  });

  it("does not let a guard in the NEXT function count for this one", () => {
    const text = `export async function open() { return 1; }\nexport async function closed() { await requireRole("ADMIN"); }`;
    expect(unguardedActions(text)).toEqual(["open"]);
  });

  it("does not count a mention that is not a call", () => {
    expect(unguardedActions(`export async function sneaky() { /* requireRole */ return 1; }`)).toEqual(["sneaky"]);
  });

  it("catches an unguarded last function in the file", () => {
    expect(unguardedActions(`export async function g() { await requireSession(); }\nexport async function tail() { return 2; }`)).toEqual(["tail"]);
  });
});

describe("every server action checks who is calling", () => {
  // The only actions that may run without a signed-in user: the login form and sign-out.
  const PUBLIC_ACTIONS = new Set(["actions/auth.ts:login", "actions/auth.ts:logout"]);

  const actionFiles = walk(path.join(SRC, "lib", "actions"), (f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));

  it("finds the action files", () => {
    expect(actionFiles.length).toBeGreaterThan(8);
  });

  for (const file of actionFiles) {
    it(`${rel(file)}: every exported action calls a guard`, () => {
      const missing = unguardedActions(read(file), (name) => PUBLIC_ACTIONS.has(`${rel(file).replace("lib/", "")}:${name}`));
      expect(missing).toEqual([]);
    });
  }

  it("a 'use server' file exports only async functions (Next.js refuses anything else)", () => {
    for (const file of actionFiles) {
      const text = read(file);
      if (!text.trimStart().startsWith('"use server"')) continue;
      expect(text.match(/^export (const|let|var|class|function) /gm) ?? [], rel(file)).toEqual([]);
    }
  });
});

describe("every admin page and area layout checks the permission", () => {
  const adminPages = walk(path.join(SRC, "app", "admin"), (f) => f.endsWith("page.tsx"));

  it("finds the admin pages", () => {
    expect(adminPages.length).toBeGreaterThanOrEqual(15);
  });

  for (const file of adminPages) {
    it(`${rel(file)} calls requirePermission or requireRole`, () => {
      expect(read(file)).toMatch(/\b(requirePermission|requireRole)\(/);
    });
  }

  it("the screens that existed before the four roles are OWNER-only (legacyAdmin.area, or shopify.manage)", () => {
    // The pages with their own permission (the home, and the screens built for the Manager too).
    const ownPermission: Record<string, string> = {
      "app/admin/page.tsx": "dashboard.view",
      "app/admin/callbacks/page.tsx": "callbacks.viewAll",
      "app/admin/blacklist/page.tsx": "blacklist.view",
      "app/admin/sales/page.tsx": "sales.recordForAgent", // T-TEAM D (checked as soon as the screen exists)
      "app/admin/sales/new/page.tsx": "sales.recordForAgent",
      "app/admin/reports/calls/page.tsx": "callActivity.view", // T-CORRECT: the Manager corrects calls from here
      "app/admin/users/page.tsx": "users.view",
      "app/admin/business-settings/page.tsx": "settings.rules",
      "app/admin/uploads/page.tsx": "reports.upload",
      "app/admin/uploads/[id]/page.tsx": "reports.history",
      "app/admin/uploads/held/page.tsx": "etapsUsers.map",
      "app/admin/call-agents/page.tsx": "etapsUsers.map",
      "app/admin/assignments/page.tsx": "assignments.view", // T-ASSIGN: the Manager runs and watches the daily assignment too
      "app/admin/assignments/record/page.tsx": "assignments.view",
      "app/admin/assignments/holidays/page.tsx": "calendar.edit", // the agents' holidays
      "app/admin/assignments/manual/page.tsx": "assignments.manual",
      "app/admin/agents/[id]/page.tsx": "agents.history",
      "app/admin/disposition-rules/page.tsx": "settings.rules",
      "app/admin/stop-list/page.tsx": "stoplist.view",
      "app/admin/eligibility/page.tsx": "eligibility.explain",
      "app/admin/whatsapp/page.tsx": "calendar.edit",
      "app/admin/whatsapp/exclusions/page.tsx": "whatsapp.exclusions",
    };
    for (const [page, permission] of Object.entries(ownPermission)) {
      if (!existsSync(path.join(SRC, page))) continue;
      expect(read(path.join(SRC, page)), page).toContain(`requirePermission("${permission}")`);
    }
    const ownerOnlyPages = adminPages.filter((f) => !(rel(f) in ownPermission));
    expect(ownerOnlyPages.length).toBeGreaterThanOrEqual(10); // sanity floor; Call Activity moved to callActivity.view (T-CORRECT)
    for (const file of ownerOnlyPages) {
      expect(read(file), rel(file)).toMatch(/requirePermission\("(legacyAdmin\.area|shopify\.manage)"\)/);
    }
  });

  it("the uploads screens exist only while the ledger switch is ON", () => {
    for (const page of ["app/admin/uploads/page.tsx", "app/admin/uploads/[id]/page.tsx", "app/admin/uploads/held/page.tsx"]) {
      expect(read(path.join(SRC, page)), page).toContain('isSwitchOn("LEDGER_MODE"');
      expect(read(path.join(SRC, page)), page).toContain("notFound()");
    }
    expect(read(path.join(SRC, "app/admin/layout.tsx"))).toContain('isSwitchOn("LEDGER_MODE"');
  });

  it("the held-order actions check the permission AND the ledger switch on the server", () => {
    const actions = read(path.join(SRC, "lib/actions/etaps-held.ts"));
    for (const [fn, permission] of [["mapEtapsUser", "etapsUsers.map"], ["mapStatusWordAction", "mappings.manage"], ["fixHeldPhone", "customers.fixPhones"], ["ignoreHeldRow", "mappings.manage"]]) {
      const body = actions.slice(actions.indexOf(`export async function ${fn}(`));
      const head = body.slice(0, 400);
      expect(head, fn).toContain(`requirePermission("${permission}")`);
      expect(head, fn).toContain('isSwitchOn("LEDGER_MODE"');
    }
  });

  it("the Stop list screen and its download exist only while RULES_MODE is ON, and every Stop list action checks the permission and the switch", () => {
    expect(read(path.join(SRC, "app/admin/stop-list/page.tsx"))).toMatch(/isSwitchOn\("RULES_MODE"[\s\S]*notFound\(\)/);
    const download = read(path.join(SRC, "app/api/stop-list/download/route.ts"));
    expect(download).toContain('hasPermission("stoplist.download")');
    expect(download).toContain('isSwitchOn("RULES_MODE"');
    expect(download).toContain('STOPLIST_DOWNLOADED');
    const actions = read(path.join(SRC, "lib/actions/stop-list.ts"));
    for (const [fn, permission] of [["addStopListEntryAction", "stoplist.add"], ["clearStopListEntryAction", "stoplist.clear"], ["fixWrongNumberAction", "customers.fixPhones"]]) {
      const head = actions.slice(actions.indexOf(`export async function ${fn}(`)).slice(0, 300);
      expect(head, fn).toContain(`requirePermission("${permission}")`);
      expect(head, fn).toContain('isSwitchOn("RULES_MODE"');
    }
  });

  it("the WhatsApp actions, pages and download check the permission on the server, and the operator side checks the switch", () => {
    const operator = read(path.join(SRC, "lib/actions/whatsapp.ts"));
    for (const [fn, permission] of [["generateTodaysFileAction", "whatsapp.generateFile"], ["markBatchSentAction", "whatsapp.markSent"], ["cancelBatchAction", "whatsapp.generateFile"], ["removeBatchItemAction", "whatsapp.generateFile"]]) {
      const head = operator.slice(operator.indexOf(`export async function ${fn}(`)).slice(0, 300);
      expect(head, fn).toContain(`requirePermission("${permission}")`);
      expect(head, fn).toContain('isSwitchOn("WHATSAPP_MODE"');
    }
    const setup = read(path.join(SRC, "lib/actions/whatsapp-setup.ts"));
    for (const [fn, permission] of [
      ["saveLayoutAction", "settings.rules"], ["saveWeeklyHoursAction", "calendar.edit"], ["addClosureAction", "calendar.edit"], ["removeClosureAction", "calendar.edit"],
      ["previewExclusionsAction", "whatsapp.exclusions"], ["confirmExclusionsAction", "whatsapp.exclusions"], ["undoExclusionUploadAction", "whatsapp.exclusions"], ["removeExclusionAction", "whatsapp.exclusions"],
    ]) {
      expect(setup.slice(setup.indexOf(`export async function ${fn}(`)).slice(0, 300), fn).toContain(`requirePermission("${permission}")`);
    }
    const download = read(path.join(SRC, "app/api/whatsapp/batches/[id]/file/route.ts"));
    expect(download).toContain('hasPermission("whatsapp.generateFile")');
    expect(download).toContain('isSwitchOn("WHATSAPP_MODE"');
    expect(download).toContain("WHATSAPP_FILE_DOWNLOADED");
    for (const page of ["app/whatsapp/page.tsx", "app/whatsapp/batches/[id]/page.tsx"]) {
      expect(read(path.join(SRC, page)), page).toContain('requirePermission("whatsapp.dashboard")');
      expect(read(path.join(SRC, page)), page).toContain('isSwitchOn("WHATSAPP_MODE"');
    }
  });

  it("the old assignment engine skips customers in today's WhatsApp file only while the switch is ON", () => {
    const engine = read(path.join(SRC, "lib/assignment.ts"));
    expect(engine).toContain('isSwitchOn("WHATSAPP_MODE", prisma)) ? await customersInTodaysFile');
  });

  it("the rule actions check the permission; only the Owner turns the rules on; the business settings screen cannot turn them on", () => {
    const actions = read(path.join(SRC, "lib/actions/disposition-rules.ts"));
    for (const [fn, permission] of [["saveDispositionRule", "settings.rules"], ["applyAgreedDefaultsAction", "settings.rules"], ["turnOnRulesAction", "switches.manage"]]) {
      expect(actions.slice(actions.indexOf(`export async function ${fn}(`)).slice(0, 300), fn).toContain(`requirePermission("${permission}")`);
    }
    expect(read(path.join(SRC, "lib/actions/business-settings.ts"))).toContain('submitted.get("RULES_MODE")?.value === true');
  });

  it("the layouts of the protected areas call a guard", () => {
    for (const layout of ["app/admin/layout.tsx", "app/agent/layout.tsx", "app/whatsapp/layout.tsx"]) {
      expect(read(path.join(SRC, layout)), layout).toMatch(/\b(requirePermission|requireRole)\(/);
    }
  });

  it("the whatsapp and account pages call a guard", () => {
    for (const page of ["app/whatsapp/page.tsx", "app/account/password/page.tsx"]) {
      expect(read(path.join(SRC, page)), page).toMatch(GUARD_CALL);
    }
  });
});

describe("route handlers under /api", () => {
  // Handlers that are public on purpose, each with the reason.
  const PUBLIC_ROUTES: Record<string, string> = {
    "app/api/auth/[...nextauth]/route.ts": "the Auth.js sign-in endpoints",
    "app/api/health/route.ts": "hosting health check; reveals nothing",
    "app/api/csp-report/route.ts": "browser violation reports; logs one safe line",
    "app/api/session/invalid/route.ts": "clears a revoked session cookie",
    "app/api/shopify/webhooks/route.ts": "Shopify calls it; protected by the HMAC signature check",
    "app/api/cron/daily-assignment/route.ts": "Railway's scheduler calls it; protected by the CRON_SECRET bearer check (the secret is checked before anything else)",
  };

  const routes = walk(path.join(SRC, "app", "api"), (f) => f.endsWith("route.ts"));

  it("finds the route handlers", () => {
    expect(routes.length).toBeGreaterThanOrEqual(7);
  });

  // Thin route files whose handler (with the guard) lives in src/lib.
  const DELEGATED_ROUTES: Record<string, string> = {
    "app/api/etaps/preview/route.ts": "handlePreview",
    "app/api/etaps/upload/route.ts": "handleUpload",
    "app/api/etaps/clear-old-files/route.ts": "handleClearOldFiles",
  };

  for (const file of routes) {
    const key = rel(file);
    it(`${key} is guarded or listed as public on purpose`, () => {
      if (key in PUBLIC_ROUTES) return;
      if (key in DELEGATED_ROUTES) {
        expect(read(file)).toContain(`${DELEGATED_ROUTES[key]}(request)`);
        return;
      }
      expect(read(file)).toMatch(/\b(hasPermission|requirePermission|getSession)\(/);
    });
  }

  it("the etaps upload endpoints check origin, permission and the ledger switch before reading the body", () => {
    const handler = read(path.join(SRC, "lib/etaps/upload-request.ts"));
    const gate = handler.slice(handler.indexOf("async function gate("), handler.indexOf("type Parsed"));
    expect(gate).toContain("isSameOriginRequest(request.headers)");
    expect(gate).toContain('hasPermission("reports.upload")');
    expect(gate).toContain('isSwitchOn("LEDGER_MODE"');
    expect(gate.indexOf("isSameOriginRequest")).toBeLessThan(gate.indexOf("hasPermission"));
    expect(gate.indexOf("hasPermission")).toBeLessThan(gate.indexOf("isSwitchOn"));
    for (const fn of ["handlePreview", "handleUpload", "handleClearOldFiles"]) {
      const body = handler.slice(handler.indexOf(`export async function ${fn}(`));
      expect(body.slice(0, 200), fn).toContain("await gate(request)");
    }
  });

  it("the forced wrong-day upload needs the Owner-only permission", () => {
    expect(read(path.join(SRC, "lib/etaps/upload-request.ts"))).toContain('"reports.forceWindow"');
  });

  it("the Shopify connect and callback routes require the Owner-only permission", () => {
    for (const route of ["app/api/shopify/connect/route.ts", "app/api/shopify/callback/route.ts"]) {
      expect(read(path.join(SRC, route)), route).toContain('hasPermission("shopify.manage")');
    }
  });

  it("the Shopify webhook verifies the signature before doing anything", () => {
    expect(read(path.join(SRC, "app/api/shopify/webhooks/route.ts"))).toContain("verifyWebhookHmac(");
  });
});
