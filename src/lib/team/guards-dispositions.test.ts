import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// T-TEAM C (docs/GROUND_RULES.md rules 4, 6, 7): the new disposition rows are inserted by an audited action behind a permission
// check and a preview hash, never by a migration, and an existing row is never changed by it.
const read = (file: string) => readFileSync(path.join(process.cwd(), file), "utf8");

describe("adding the three dispositions", () => {
  const actions = read("src/lib/actions/disposition-rules.ts");
  const body = actions.slice(actions.indexOf("export async function addTeamDispositionsAction"));

  it("is guarded first, by the same permission as the other rule changes", () => {
    expect(body.indexOf('requirePermission("settings.rules")')).toBeGreaterThan(-1);
    expect(body.indexOf('requirePermission("settings.rules")')).toBeLessThan(body.indexOf("prisma"));
  });
  it("acts only on what was previewed", () => {
    expect(body).toContain("teamDispositionsHash(plan)");
    expect(body).toContain('formData.get("previewHash")');
  });
  it("only inserts (never updates or deletes a rule) and audits every row", () => {
    expect(body).toContain("statusRule.create");
    expect(body).not.toMatch(/statusRule\.(update|updateMany|upsert|delete|deleteMany)\(/);
    expect(body).toContain("DISPOSITION_RULE_ADDED");
  });
});

describe("no migration inserts or changes disposition rows", () => {
  it("the T-TEAM migration only adds nullable columns, an index and a foreign key", () => {
    const sql = read("prisma/migrations/20261105100000_team_requests/migration.sql");
    expect(sql).not.toMatch(/^\s*(INSERT|UPDATE|DELETE|DROP|TRUNCATE)\b/im); // "ON DELETE / ON UPDATE" inside the foreign key is not a statement
    expect(sql).not.toMatch(/StatusRule/);
  });
});
