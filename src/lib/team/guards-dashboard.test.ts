import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// T-TEAM A (docs/GROUND_RULES.md rule 6): the dashboard and its two list screens check their permission on the server.
// They are for the Owner and the Manager only (src/lib/permissions.ts, tested there).
const read = (file: string) => readFileSync(path.join(process.cwd(), "src", file), "utf8");

describe("the dashboard screens are guarded on the server", () => {
  it.each([
    ["app/admin/page.tsx", "dashboard.view"],
    ["app/admin/callbacks/page.tsx", "callbacks.viewAll"],
    ["app/admin/blacklist/page.tsx", "blacklist.view"],
  ])("%s asks for %s before it reads anything", (file, permission) => {
    const text = read(file);
    const body = text.slice(text.indexOf("export default async function"));
    const guard = body.indexOf(`requirePermission("${permission}")`);
    expect(guard, `${file} has no ${permission} check`).toBeGreaterThan(-1);
    expect(body.indexOf("prisma"), "reads data before the check").toBeGreaterThan(guard);
  });

  it("the Owner-only customer links are not shown to the Manager", () => {
    for (const file of ["app/admin/page.tsx", "app/admin/callbacks/page.tsx", "app/admin/blacklist/page.tsx"]) {
      expect(read(file), file).toContain('can(session.user.effectiveRole, "legacyAdmin.area")');
    }
  });

  it("no screen here changes any data (read only)", () => {
    for (const file of ["app/admin/page.tsx", "app/admin/callbacks/page.tsx", "app/admin/blacklist/page.tsx", "lib/team/sales-db.ts", "lib/team/callbacks-db.ts", "lib/team/blacklist-db.ts"]) {
      expect(read(file), file).not.toMatch(/\.(create|update|delete|upsert|createMany|updateMany|deleteMany)\(/);
    }
  });
});
