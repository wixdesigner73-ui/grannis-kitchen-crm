import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { APPROVAL_FILE_NAME, scanMigrationSql } from "@/lib/migration-safety";

const rules = (sql: string, approved = false) => scanMigrationSql(sql, { approved }).map((v) => v.rule);

describe("scanMigrationSql: allowed (additive) statements", () => {
  it.each([
    'CREATE TABLE "PendingSale" ("id" TEXT NOT NULL, CONSTRAINT "PendingSale_pkey" PRIMARY KEY ("id"));',
    'CREATE UNIQUE INDEX "Order_invoiceNo_key" ON "Order"("invoiceNo");',
    'CREATE INDEX "Order_state_idx" ON "Order"("state");',
    "CREATE TYPE \"OrderState\" AS ENUM ('OPEN', 'DELIVERED');",
    "ALTER TYPE \"Role\" ADD VALUE 'OWNER';",
    'ALTER TABLE "User" ADD COLUMN "sessionVersion" INTEGER NOT NULL DEFAULT 0;',
    'ALTER TABLE "User" ADD COLUMN "lockedUntil" TIMESTAMP(3);',
    'ALTER TABLE "Order" ALTER COLUMN "customerId" DROP NOT NULL;',
    'ALTER TABLE "Order" ADD CONSTRAINT "Order_lastUploadId_fkey" FOREIGN KEY ("lastUploadId") REFERENCES "ReportUpload"("id") ON DELETE SET NULL ON UPDATE CASCADE;',
    "INSERT INTO \"TestPhone\" (\"phoneE164\") VALUES ('+923222222222') ON CONFLICT DO NOTHING;",
    'ALTER TABLE "User" ADD COLUMN "a" INTEGER NOT NULL DEFAULT 0, ADD COLUMN "b" TEXT;',
  ])("allows %s", (sql) => {
    expect(rules(sql)).toEqual([]);
  });

  it("ignores forbidden words inside comments and quoted text", () => {
    const sql = `-- we never DROP TABLE here\n/* DELETE FROM x; */\nINSERT INTO "T" ("note") VALUES ('DROP TABLE x; DELETE FROM y') ON CONFLICT DO NOTHING;`;
    expect(rules(sql)).toEqual([]);
  });

  it("does not mistake a column called type for a type change", () => {
    expect(rules('ALTER TABLE "T" ALTER COLUMN "type" DROP NOT NULL;')).toEqual([]);
  });
});

describe("scanMigrationSql: forbidden statements", () => {
  it.each([
    ['DROP TABLE "Order";', "DROP"],
    ['ALTER TABLE "Order" DROP COLUMN "deliveryStatus";', "DROP"],
    ['DROP INDEX "Order_state_idx";', "DROP"],
    ["DROP TYPE \"Role\";", "DROP"],
    ['ALTER TABLE "Order" DROP CONSTRAINT "x";', "DROP"],
    ['TRUNCATE TABLE "CallLog";', "TRUNCATE"],
    ['DELETE FROM "Customer" WHERE "source" = \'SEED\';', "DELETE"],
    ['ALTER TABLE "Order" RENAME COLUMN "a" TO "b";', "RENAME"],
    ['ALTER TABLE "Order" RENAME TO "Orders";', "RENAME"],
    ['ALTER TYPE "Role" RENAME TO "Role_old";', "RENAME"],
    ['ALTER TABLE "Order" ALTER COLUMN "totalAmount" TYPE DECIMAL(14,2);', "ALTER_TYPE_OF_COLUMN"],
    ['ALTER TABLE "Order" ALTER COLUMN "totalAmount" SET DATA TYPE TEXT;', "ALTER_TYPE_OF_COLUMN"],
    ['ALTER TABLE "Order" ALTER COLUMN "customerId" SET NOT NULL;', "SET_NOT_NULL"],
    ['ALTER TABLE "Order" ALTER COLUMN "deliveryStatus" DROP DEFAULT;', "SET_OR_DROP_DEFAULT"],
    ['ALTER TABLE "Order" ALTER COLUMN "deliveryStatus" SET DEFAULT \'X\';', "SET_OR_DROP_DEFAULT"],
    ['ALTER TABLE "User" ADD COLUMN "x" TEXT NOT NULL;', "ADD_NOT_NULL_WITHOUT_DEFAULT"],
    ['ALTER TABLE "User" ADD COLUMN "a" TEXT, ADD COLUMN "x" INTEGER NOT NULL;', "ADD_NOT_NULL_WITHOUT_DEFAULT"],
  ])("flags %s as %s", (sql, rule) => {
    expect(rules(sql)).toContain(rule);
  });

  it("reports the line number of the offending statement", () => {
    const violations = scanMigrationSql('CREATE TABLE "A" ("id" TEXT);\n\nDROP TABLE "A";\n');
    expect(violations).toHaveLength(1);
    expect(violations[0]).toMatchObject({ rule: "DROP", line: 3 });
  });

  it("is case-insensitive", () => {
    expect(rules('drop table "x";')).toContain("DROP");
  });
});

describe("scanMigrationSql: UPDATE and INSERT need a written approval", () => {
  const update = `UPDATE "Order" SET "state" = 'DELIVERED' WHERE "deliveryStatus" = 'DELIVERED';`;
  const insert = `INSERT INTO "StatusRule" ("key") VALUES ('X');`;
  it("flags them without approval", () => {
    expect(rules(update)).toContain("UPDATE_NEEDS_APPROVAL");
    expect(rules(insert)).toContain("INSERT_NEEDS_APPROVAL");
  });
  it("accepts them when the migration folder has the approval file", () => {
    expect(rules(update, true)).toEqual([]);
    expect(rules(insert, true)).toEqual([]);
  });
  it("approval never excuses a forbidden statement", () => {
    expect(rules('DROP TABLE "Order";', true)).toContain("DROP");
  });
});

// ---- the real prisma/migrations folder ------------------------------------

const MIGRATIONS_DIR = path.join(process.cwd(), "prisma", "migrations");

// The three migrations that are already applied to the live database. They are
// pinned by checksum (line endings normalised) so nobody edits an applied
// migration, and they are exempt from the scan because they predate it.
const APPLIED_MIGRATIONS: Record<string, string> = {
  "20260928110823_init": "08759a684ec2bcf4d34c2cc1c11c1b91f7dba39e6877df7f38ceaf4384b75246",
  "20261012140000_add_calling_campaign_shopify_tables": "95531be4f430b035aed96dc2928143034490f12d33a7609c2276baed3e780465",
  "20261013171200_add_agent_on_duty": "2c8fdce62016915b50d28e2ed1f8ea28c3e1993006c564a664d5d727b545f5de",
};

const sha256 = (text: string) => createHash("sha256").update(text.replace(/\r\n/g, "\n"), "utf8").digest("hex");
const folders = readdirSync(MIGRATIONS_DIR, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name);

describe("prisma/migrations folder", () => {
  it.each(Object.keys(APPLIED_MIGRATIONS))("applied migration %s is unchanged", (name) => {
    const sql = readFileSync(path.join(MIGRATIONS_DIR, name, "migration.sql"), "utf8");
    expect(sha256(sql)).toBe(APPLIED_MIGRATIONS[name]);
  });

  // Prisma checksums the raw bytes of each migration file, so every file under
  // prisma/migrations must be LF-only on every machine (.gitattributes enforces
  // this on checkout; this test catches a copy that was converted to CRLF).
  it("has LF-only line endings in every migration file", () => {
    const withCarriageReturns: string[] = [];
    const visit = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) visit(full);
        else if (readFileSync(full).includes(0x0d)) withCarriageReturns.push(path.relative(MIGRATIONS_DIR, full));
      }
    };
    visit(MIGRATIONS_DIR);
    expect(withCarriageReturns).toEqual([]);
  });

  const newFolders = folders.filter((name) => !(name in APPLIED_MIGRATIONS));
  it("has no problems in new migrations (or there are none yet)", () => {
    const problems: string[] = [];
    for (const name of newFolders) {
      const sql = readFileSync(path.join(MIGRATIONS_DIR, name, "migration.sql"), "utf8");
      const approved = existsSync(path.join(MIGRATIONS_DIR, name, APPROVAL_FILE_NAME));
      for (const violation of scanMigrationSql(sql, { approved })) {
        problems.push(`${name} line ${violation.line}: ${violation.rule}: ${violation.statement}`);
      }
    }
    expect(problems).toEqual([]);
  });
});
