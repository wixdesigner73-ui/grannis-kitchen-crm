// T-HISTORY command line. Run with:  npx tsx scripts/history-import.ts <command> [options]
// Commands (see docs/HISTORY_IMPORT.md):
//   stage    --stage-dir D --orders file@YYYY-MM-DD [--orders ...] --calls file [--calls ...]   read the files once, check every row
//   plan     --stage-dir D                                                                     dry run: what each month would do (writes nothing)
//   aliases  --stage-dir D                                                                     register the call-agent names (new ones are PENDING)
//   orders   --stage-dir D [--months 2026-01,2026-02]                                          apply the orders, one month = one transaction
//   calls    --stage-dir D                                                                     apply the calls (only when every agent name is confirmed)
//   near     [--dry-run]                                                                       the approved near-match pass for older orders still without an invoice
//   credit                                                                                     credit manual orders from the call links
// A database that is not on this computer needs the full live procedure (docs/HISTORY_IMPORT.md); this script refuses it
// unless every safety check passes (src/lib/history/live-guard.ts). The database address is never printed.
// The live database address is read from HISTORY_DATABASE_URL (set only in your own PowerShell window, see docs/HISTORY_IMPORT.md);
// without it the local DATABASE_URL is used. This script builds its own database client on purpose: the app's guard
// (src/lib/db-guard.ts) refuses every non-local database from a laptop, and this script replaces it with the stricter live guard.
//   verify                                                                                     read-only counts to compare with the dry run

import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { PrismaClient } from "@/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { checkRun, confirmPhrase, hostOfUrl, isLocalHost, makeReceipt, type Receipt } from "@/lib/history/live-guard";
import { stageCallFile, stageOrderFile, type StageManifest } from "@/lib/history/stage";
import { applyOrdersMonth, planOrdersMonth, type OrdersMonthContext } from "@/lib/history/import-orders";
import { applyNearMatches } from "@/lib/history/near-pass";
import { applyCallsMonth, creditManualOrders, unconfirmedAliases, upsertAliases } from "@/lib/history/import-calls";
import { readStaged, type StagedCall } from "@/lib/history/stage";
import type { DateKey } from "@/lib/time";

const dbUrl = process.env.HISTORY_DATABASE_URL ?? process.env.DATABASE_URL ?? "";
// Creating the client does not connect; nothing is contacted before guard() has checked the host.
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: dbUrl, max: 4 }) });

type Staged = StageManifest & { prefix: string; exportedOn?: DateKey };

function args(argv: string[]) {
  const out: Record<string, string[]> = {};
  for (let i = 0; i < argv.length; i++) if (argv[i].startsWith("--")) { const k = argv[i].slice(2); (out[k] ??= []).push(argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : "true"); }
  return out;
}
const one = (a: Record<string, string[]>, k: string) => a[k]?.[0];

function readManifest(dir: string): Staged[] {
  const f = path.join(dir, "manifest.json");
  if (!fs.existsSync(f)) throw new Error("No manifest.json: run the stage command first.");
  return JSON.parse(fs.readFileSync(f, "utf8"));
}
const mb = () => Math.round(process.memoryUsage().rss / 1048576);
const sec = (ms: number) => (ms / 1000).toFixed(1) + "s";

type GuardKind = "dry-run" | "names" | "apply" | "apply-calls";

// What a fresh dry run and the later apply both see of the live database: the files, the customer and order counts, the migrations.
async function fingerprint(shas: string[]) {
  const [c, o, m] = await Promise.all([prisma.customer.count(), prisma.order.count(), prisma.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM "_prisma_migrations"`]);
  const migrations = Number(m[0]?.n ?? 0);
  return { migrations, hash: createHash("sha256").update(JSON.stringify([[...shas].sort(), c, o, migrations])).digest("hex") };
}

const readJson = <T>(f?: string): T | null => (f && fs.existsSync(f) ? (JSON.parse(fs.readFileSync(f, "utf8").replace(/^\uFEFF/, "")) as T) : null);

async function guard(kind: GuardKind, a: Record<string, string[]>, fileSha256s: string[], opts: { fingerprint?: boolean } = {}) {
  const host = hostOfUrl(dbUrl);
  if (isLocalHost(host)) return;
  // 1. the host check comes first and needs no connection
  const pre = checkRun({ mode: "dry-run", databaseUrl: dbUrl, expectHost: one(a, "expect-host"), fileSha256s, unconfirmedAgentNames: 0, now: new Date() });
  if (!pre.ok) { console.log("REFUSED:\n - " + pre.reasons.join("\n - ")); process.exit(3); }
  if (kind === "dry-run" || kind === "names") return;
  // 2. the checks that need no connection (receipt, typed confirmation, backup age) come before any query
  const early = checkRun({
    mode: "apply", databaseUrl: dbUrl, expectHost: one(a, "expect-host"), confirm: one(a, "confirm"), receipt: readJson<Receipt>(one(a, "receipt")),
    backup: readJson(one(a, "backup-manifest")), fileSha256s, unconfirmedAgentNames: 0, now: new Date(),
  });
  if (!early.ok) { console.log("REFUSED:\n - " + early.reasons.join("\n - ")); process.exit(3); }
  // 3. an apply also needs the dry-run receipt, the typed confirmation, a fresh backup and (for calls) confirmed names
  const [c, o, pending, fp] = await Promise.all([prisma.customer.count(), prisma.order.count(), prisma.callAgentAlias.count({ where: { kind: "PENDING" } }), opts.fingerprint ? fingerprint(fileSha256s) : Promise.resolve(null)]);
  const r = checkRun({
    mode: "apply", databaseUrl: dbUrl, expectHost: one(a, "expect-host"), confirm: one(a, "confirm"), receipt: readJson<Receipt>(one(a, "receipt")),
    backup: readJson(one(a, "backup-manifest")), fileSha256s, planHash: fp?.hash ?? null, liveCounts: { Customer: c, Order: o },
    unconfirmedAgentNames: kind === "apply-calls" ? pending : 0, now: new Date(),
  });
  if (!r.ok) { console.log("REFUSED:\n - " + r.reasons.join("\n - ")); process.exit(3); }
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const a = args(rest);
  const stageDir = one(a, "stage-dir") ?? "";
  if (!cmd) { console.log("Commands: stage, plan, aliases, orders, calls, credit"); return; }
  console.log(isLocalHost(hostOfUrl(dbUrl)) ? "database host is local" : `database host is REMOTE: ${hostOfUrl(dbUrl) ?? "unreadable"}`);

  if (cmd === "stage") {
    fs.mkdirSync(stageDir, { recursive: true });
    const list: Staged[] = [];
    let i = 0;
    for (const spec of a.orders ?? []) {
      const [file, exportedOn] = spec.split("@");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(exportedOn ?? "")) throw new Error("Each --orders needs the export date: file@YYYY-MM-DD");
      const prefix = `o${++i}`;
      const t0 = Date.now();
      const r = await stageOrderFile(file, stageDir, prefix);
      if (!r.ok) { console.log(`REFUSED ${path.basename(file)}: ${r.message}`, JSON.stringify(r.errors.slice(0, 10))); process.exit(2); }
      console.log(`staged ${path.basename(file)}: ${r.staged} rows, ${Object.keys(r.months).length} months, ${r.duplicatesDropped} repeated invoices, ${sec(Date.now() - t0)}, ${mb()} MB`);
      list.push({ ...r, prefix, exportedOn });
    }
    for (const file of a.calls ?? []) {
      const prefix = `c${++i}`;
      const t0 = Date.now();
      const r = await stageCallFile(file, stageDir, prefix);
      if (!r.ok) { console.log(`REFUSED ${path.basename(file)}: ${r.message}`, JSON.stringify(r.errors.slice(0, 10))); process.exit(2); }
      console.log(`staged ${path.basename(file)} (${r.layout}): ${r.staged} calls kept, skipped ${JSON.stringify(r.skipped)}, ${r.duplicatesDropped} duplicates, ${sec(Date.now() - t0)}, ${mb()} MB`);
      list.push({ ...r, prefix });
    }
    fs.writeFileSync(path.join(stageDir, "manifest.json"), JSON.stringify(list));
    return;
  }

  const manifest = readManifest(stageDir);
  const orderFiles = manifest.filter((m) => m.kind === "ORDERS").sort((x, y) => (x.exportedOn ?? "").localeCompare(y.exportedOn ?? ""));
  const callFiles = manifest.filter((m) => m.kind === "CALLS");
  const ctxFor = (m: Staged): OrdersMonthContext => ({ stageDir, prefix: m.prefix, filename: path.basename(m.file), fileSha256: m.sha256, exportedOn: m.exportedOn!, actorId: null });

  if (cmd === "plan" || cmd === "orders") {
    await guard(cmd === "plan" ? "dry-run" : "apply", a, manifest.map((m) => m.sha256), { fingerprint: cmd === "orders" });
    const only = one(a, "months")?.split(",");
    const summary: unknown[] = [];
    let peak = 0;
    for (const m of orderFiles) {
      for (const month of Object.keys(m.months).sort()) {
        if (only && !only.includes(month)) continue;
        const t0 = Date.now();
        const plan = await planOrdersMonth(prisma, ctxFor(m), month);
        if (cmd === "plan") {
          const c = plan.counts;
          console.log(`${m.prefix} ${month}: rows ${plan.rowsRead} create ${c.toCreate} adopt ${c.adopted} update ${c.existingUpdated} unchanged ${c.existingUnchanged} seed-matched ${c.seedMatched} ambiguous ${c.ambiguousLegacy} new-customers ${c.newCustomers} drafts ${c.skippedDraft} merged ${c.skippedMerged} held ${c.heldInvalidPhone}+${c.heldStatusWord} test ${c.test} pauses ${c.draftPauses} (${sec(Date.now() - t0)}, ${mb()} MB)`);
          summary.push({ file: m.prefix, month, ...c });
        } else {
          const res = await applyOrdersMonth(prisma, ctxFor(m), month, plan);
          peak = Math.max(peak, mb());
          const c = plan.counts;
          console.log(res.skipped ? `${m.prefix} ${month}: already done, skipped` : `${m.prefix} ${month}: created ${c.toCreate} adopted ${c.adopted} updated ${c.existingUpdated} new-customers ${c.newCustomers} seed-matched ${c.seedMatched} ambiguous ${c.ambiguousLegacy} (${sec(res.ms ?? 0)}, ${mb()} MB)`);
          summary.push({ file: m.prefix, month, skipped: res.skipped, ms: res.ms, rssMb: mb(), ...c });
        }
      }
    }
    fs.writeFileSync(path.join(stageDir, cmd === "plan" ? "plan-summary.json" : "orders-applied.json"), JSON.stringify(summary, null, 1));
    console.log(`peak memory ${peak || mb()} MB`);
    if (cmd === "plan") {
      // calls, read only: how many calls belong to a customer who exists now (the real run also counts customers the orders create)
      const t = { read: 0, toCustomers: 0 };
      for (const m of callFiles) for (const month of Object.keys(m.months).sort()) {
        const calls: StagedCall[] = [];
        for await (const c of readStaged<StagedCall>(stageDir, m.prefix, month)) calls.push(c);
        const phones = [...new Set(calls.map((c) => c.ph))];
        const known = new Set<string>();
        for (let i = 0; i < phones.length; i += 3000) for (const c of await prisma.customer.findMany({ where: { phoneE164: { in: phones.slice(i, i + 3000) } }, select: { phoneE164: true } })) known.add(c.phoneE164!);
        t.read += calls.length; t.toCustomers += calls.filter((c) => known.has(c.ph)).length;
      }
      console.log(`calls: ${t.read} kept after checks, ${t.toCustomers} belong to customers that exist today (more will, once the orders create customers)`);
      if (!isLocalHost(hostOfUrl(dbUrl))) {
        const host = hostOfUrl(dbUrl)!;
        const fp = await fingerprint(manifest.map((m) => m.sha256));
        const receipt = makeReceipt({ host, fileSha256s: manifest.map((m) => m.sha256), planHash: fp.hash, migrations: fp.migrations, now: new Date() });
        const out = one(a, "receipt-out") ?? path.join(stageDir, "receipt.json");
        fs.writeFileSync(out, JSON.stringify(receipt, null, 1));
        console.log(`DRY RUN RECEIPT written to ${out}\nreceipt id: ${receipt.id}\nto apply, type exactly: ${confirmPhrase(host, receipt.id)}`);
      }
    }
    return;
  }

  if (cmd === "aliases") {
    const merged: NonNullable<StageManifest["agents"]> = {};
    for (const m of callFiles) for (const [k, v] of Object.entries(m.agents ?? {})) {
      const e = (merged[k] ??= { spellings: [], count: 0, first: v.first, last: v.last });
      e.count += v.count; e.spellings = [...new Set([...e.spellings, ...v.spellings])].slice(0, 8);
      if (v.first < e.first) e.first = v.first; if (v.last > e.last) e.last = v.last;
    }
    await guard("names", a, manifest.map((m) => m.sha256));
    const r = await upsertAliases(prisma, merged);
    const pending = await unconfirmedAliases(prisma, Object.keys(merged));
    console.log(`names found ${r.total}, new ${r.created}, still to confirm ${pending.length}`);
    return;
  }

  if (cmd === "calls") {
    await guard("apply-calls", a, manifest.map((m) => m.sha256));
    const names = [...new Set(callFiles.flatMap((m) => Object.keys(m.agents ?? {})))];
    const open = await unconfirmedAliases(prisma, names);
    if (open.length) { console.log(`REFUSED: ${open.length} call-agent name(s) are not confirmed yet.`); process.exit(3); }
    const totals = { read: 0, notACustomer: 0, inserted: 0, alreadyThere: 0 };
    for (const m of callFiles) {
      for (const month of Object.keys(m.months).sort()) {
        const r = await applyCallsMonth(prisma, { stageDir, prefix: m.prefix, filename: path.basename(m.file), fileSha256: m.sha256, actorId: null }, month);
        if (!r.skipped) { totals.read += r.read; totals.notACustomer += r.notACustomer; totals.inserted += r.inserted; totals.alreadyThere += r.alreadyThere; }
        console.log(r.skipped ? `${m.prefix} ${month}: already done, skipped` : `${m.prefix} ${month}: read ${r.read} stored ${r.inserted} not a customer ${r.notACustomer} already there ${r.alreadyThere} (${sec(r.ms)}, ${mb()} MB)`);
      }
    }
    console.log("calls total", JSON.stringify(totals));
    return;
  }

  if (cmd === "near") {
    await guard(a["dry-run"] ? "dry-run" : "apply", a, manifest.map((m) => m.sha256));
    console.log(JSON.stringify(await applyNearMatches(prisma, { actorId: null, dryRun: !!a["dry-run"] })));
    return;
  }

  if (cmd === "credit") {
    await guard("apply", a, manifest.map((m) => m.sha256));
    console.log(JSON.stringify(await creditManualOrders(prisma)));
    return;
  }
  if (cmd === "verify") {
    await guard("dry-run", a, manifest.map((m) => m.sha256));
    const q = async (strings: TemplateStringsArray) => (await prisma.$queryRaw(strings)) as Record<string, unknown>[];
    const show = (label: string, rows: Record<string, unknown>[]) => console.log(label, JSON.stringify(rows, (_k, v) => (typeof v === "bigint" ? Number(v) : v)));
    show("customers", await q`SELECT count(*) AS total, count(*) FILTER (WHERE source = 'ETAPS') AS from_etaps FROM "Customer"`);
    show("orders by source (with invoice number?)", await q`SELECT source::text AS source, ("invoiceNo" IS NOT NULL) AS has_invoice, count(*) AS n FROM "Order" GROUP BY 1, 2 ORDER BY 1, 2`);
    show("orders created by the import, by state", await q`SELECT state::text AS state, count(*) AS n FROM "Order" WHERE "historyChunkId" IS NOT NULL GROUP BY 1 ORDER BY 2 DESC`);
    show("invoice numbers used twice (must be 0)", await q`SELECT count(*) AS n FROM (SELECT "invoiceNo" FROM "Order" WHERE "invoiceNo" IS NOT NULL GROUP BY 1 HAVING count(*) > 1) d`);
    show("agent sales (SEED) still there", await q`SELECT count(*) AS n FROM "Order" WHERE source = 'SEED'`);
    show("imported calls", await q`SELECT count(*) AS n FROM "ImportedCall"`);
    show("months applied / failed", await q`SELECT kind::text AS kind, status::text AS status, count(*) AS n FROM "HistoryImportChunk" GROUP BY 1, 2 ORDER BY 1, 2`);
    show("call-agent names still to confirm", await q`SELECT count(*) AS n FROM "CallAgentAlias" WHERE kind = 'PENDING'`);
    show("customers paused for a recent draft", await q`SELECT count(*) AS n FROM "Customer" WHERE "pauseReasonKey" = 'RECENT_DRAFT'`);
    return;
  }
  console.log("Unknown command");
}

main().then(() => prisma.$disconnect()).catch(async (e) => { console.error(String((e as Error).message ?? e).slice(0, 500)); await prisma.$disconnect(); process.exit(1); });
