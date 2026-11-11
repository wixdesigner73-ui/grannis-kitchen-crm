import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { stageOrderFile } from "@/lib/history/stage";

const read = (file: string) => readFileSync(path.join(process.cwd(), file), "utf8");

describe("the history import never removes or overwrites existing data", () => {
  for (const file of ["src/lib/history/import-orders.ts", "src/lib/history/import-calls.ts", "src/lib/history/near-pass.ts", "src/lib/history/tie-break.ts", "scripts/history-import.ts"]) {
    it(`${file} has no delete, truncate, drop or db push`, () => {
      const text = read(file);
      expect(text).not.toMatch(/DELETE FROM|TRUNCATE|DROP (TABLE|COLUMN)|deleteMany|\.delete\(|db push/i);
    });
  }
  it("older agent sales (SEED) are only reported, never changed", () => {
    const text = read("src/lib/history/import-orders.ts");
    expect(text).toContain('legacyKind(l) === "CALL_CREATED"');
    expect(text).toContain("reported, never changed");
  });
  it("every month is one transaction and is recorded so a re-run adds nothing", () => {
    for (const file of ["src/lib/history/import-orders.ts", "src/lib/history/import-calls.ts"]) {
      const text = read(file);
      expect(text).toContain("$transaction(");
      expect(text).toContain("fileSha256_chunkKey");
      expect(text).toContain('prior?.status === "APPLIED"');
    }
    expect(read("src/lib/history/import-calls.ts")).toContain('ON CONFLICT ("dedupeKey") DO NOTHING');
  });
  it("the script asks the live guard before touching a database that is not local", () => {
    const text = read("scripts/history-import.ts");
    expect(text).toContain("checkRun(");
    expect(text).toContain("process.exit(3)");
  });
  it("the script builds its own client from HISTORY_DATABASE_URL and checks the host before any query", () => {
    const text = read("scripts/history-import.ts");
    expect(text).toContain("HISTORY_DATABASE_URL");
    expect(text).not.toContain("@/lib/prisma");
    expect(text.indexOf("the host check comes first")).toBeLessThan(text.indexOf("const [c, o, pending, fp] = await Promise.all"));
    for (const cmd of ["aliases", "orders", "calls", "credit", "near", "verify"]) expect(text).toContain(cmd);
    expect(text).toContain("await guard(\"names\"");
    expect(text).toContain("await guard(\"apply-calls\"");
  });
  it("the old calls stay out of CallLog and out of the dashboards", () => {
    expect(read("src/lib/history/import-calls.ts")).not.toContain('"CallLog"');
    for (const file of ["src/lib/dashboard-metrics.ts", "src/lib/call-activity.ts"]) expect(read(file)).not.toContain("importedCall");
  });
  it("the call agent screen checks the permission on the server before any data", () => {
    const text = read("src/lib/actions/call-agents.ts");
    expect(text.indexOf('requirePermission("etapsUsers.map")')).toBeGreaterThan(-1);
    expect(text.indexOf("requirePermission")).toBeLessThan(text.indexOf("prisma."));
    expect(read("src/app/admin/call-agents/page.tsx").indexOf("requirePermission")).toBeLessThan(read("src/app/admin/call-agents/page.tsx").indexOf("prisma."));
  });
});

describe("staging a file", () => {
  const header = "Invoice,Date,Customer,Phone,City,Address,Courier,Order status,Shipping status,Ops status,Total,Products";
  const stage = async (rows: string[]) => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "hist-"));
    const file = path.join(dir, "orders.csv");
    writeFileSync(file, [header, ...rows].join("\n"));
    return stageOrderFile(file, path.join(dir, "out"), "o");
  };
  it("accepts a good file and groups it by month", async () => {
    const r = await stage(["#100001,2026-03-04 10:00,A B,+923001234567,Karachi,Street 1,postex,final,delivered,dispatched,4500,Item", "#100002,2026-04-01 09:30,C D,+923007654321,Lahore,Road 2,postex,draft,ordered,,3000,Item"]);
    expect(r.ok && r.months).toEqual({ "2026-03": 1, "2026-04": 1 });
  });
  it("refuses the whole file when one date is in another format, without printing values", async () => {
    const r = await stage(["#100001,2026-03-04 10:00,A,+923001234567,K,S,p,final,delivered,,4500,I", "#100002,04/03/2026 10:00,B,+923007654321,L,R,p,final,delivered,,3000,I"]);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors).toEqual([{ row: 3, code: "DATE_FORMAT" }]);
      expect(JSON.stringify(r)).not.toContain("923007654321");
    }
  });
  it("refuses a file without the core columns", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "hist-"));
    const file = path.join(dir, "o.csv");
    writeFileSync(file, "Invoice,Date\n#1,2026-03-04 10:00");
    const r = await stageOrderFile(file, path.join(dir, "out"), "o");
    expect(r.ok).toBe(false);
  });
  it("keeps the last row of a repeated invoice count as dropped", async () => {
    const r = await stage(["#1,2026-03-04 10:00,A,+923001234567,K,S,p,final,delivered,,4500,I", "#1,2026-03-04 10:00,A,+923001234567,K,S,p,final,returned,,4500,I"]);
    expect(r.ok && r.duplicatesDropped).toBe(1);
  });
});
