// T-HISTORY: reads a history file ONCE, row by row (constant memory), checks every row, and writes one small
// newline-delimited JSON file per calendar month into a temporary folder. The import then works month by month from
// those files. Nothing is written to the database here. If even one row is in a wrong format the whole file is
// refused and nothing is kept. Values of customers are never put into messages: errors carry row numbers only.

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import ExcelJS from "exceljs";
import { parse as parseCsv } from "csv-parse";
import { cellValue } from "@/lib/etaps/read-grid";
import { normalizePhone } from "@/lib/phone";
import { callDedupeKey, mapCall, normaliseAgentName, type CallSkip } from "@/lib/history/calls";
import { monthKeyOf, parseHistoryCallDate, parseHistoryOrderDate } from "@/lib/history/dates";
import { detectBigCallLayout, detectOrderLayout, detectSmallCallLayout, parseDurationSecs, type CallColumns } from "@/lib/history/layout";

export type Cells = unknown[];

export async function* readRows(file: string): AsyncGenerator<{ n: number; cells: Cells }> {
  if (file.toLowerCase().endsWith(".csv")) {
    let n = 0;
    for await (const r of fs.createReadStream(file).pipe(parseCsv({ bom: true, relax_column_count: true }))) yield { n: ++n, cells: r as Cells };
    return;
  }
  const reader = new ExcelJS.stream.xlsx.WorkbookReader(file, { sharedStrings: "cache", styles: "ignore", hyperlinks: "ignore", worksheets: "emit", entries: "ignore" });
  for await (const sheet of reader) {
    for await (const row of sheet as unknown as AsyncIterable<ExcelJS.Row>) {
      const values = (row.values as ExcelJS.CellValue[]).slice(1);
      yield { n: row.number, cells: Array.from(values, (v) => cellValue(v) ?? null) };
    }
    return; // first sheet only
  }
}

export function sha256OfFile(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = createHash("sha256");
    fs.createReadStream(file).on("data", (d) => h.update(d)).on("end", () => resolve(h.digest("hex"))).on("error", reject);
  });
}

const text = (v: unknown): string => (v === null || v === undefined ? "" : typeof v === "string" ? v.trim() : String(v));
const textOrNull = (v: unknown): string | null => (text(v) === "" ? null : text(v));
const blank = (cells: Cells) => cells.every((v) => v === null || v === undefined || String(v).trim() === "");

export type StageError = { row: number; code: string };

// ---------------------------------------------------------------- orders

export type StagedOrder = {
  n: number; inv: string; at: string; ph: string | null; phRaw: string; tot: number;
  os: string; ss: string; ops: string; name: string | null; city: string | null; addr: string | null; prod: string | null; courier: string | null; pay: string | null;
};
export type StageManifest = {
  ok: true; kind: "ORDERS" | "CALLS"; file: string; sha256: string; layout: string; rows: number; staged: number;
  months: Record<string, number>; skipped: Record<string, number>; duplicatesDropped: number; agents?: Record<string, { spellings: string[]; count: number; first: string; last: string }>;
};
export type StageRefused = { ok: false; kind: "ORDERS" | "CALLS"; file: string; errors: StageError[]; message: string };

class MonthWriters {
  private streams = new Map<string, fs.WriteStream>();
  counts: Record<string, number> = {};
  constructor(private dir: string, private prefix: string) { fs.mkdirSync(dir, { recursive: true }); }
  write(month: string, obj: unknown) {
    let s = this.streams.get(month);
    if (!s) { s = fs.createWriteStream(path.join(this.dir, `${this.prefix}-${month}.ndjson`)); this.streams.set(month, s); }
    s.write(JSON.stringify(obj) + "\n");
    this.counts[month] = (this.counts[month] ?? 0) + 1;
  }
  async close() { await Promise.all([...this.streams.values()].map((s) => new Promise<void>((r) => s.end(r)))); }
  remove() { for (const m of Object.keys(this.counts)) fs.rmSync(path.join(this.dir, `${this.prefix}-${m}.ndjson`), { force: true }); }
}

export async function stageOrderFile(file: string, outDir: string, prefix: string): Promise<StageManifest | StageRefused> {
  const errors: StageError[] = [];
  const bad = (row: number, code: string) => { if (errors.length < 50) errors.push({ row, code }); };
  const sha256 = await sha256OfFile(file);
  const writers = new MonthWriters(outDir, prefix);
  let cols: ReturnType<typeof detectOrderLayout> | null = null;
  let rows = 0, staged = 0;
  const seen = new Set<string>();
  let duplicatesDropped = 0;
  for await (const { n, cells } of readRows(file)) {
    if (n === 1) {
      cols = detectOrderLayout(cells);
      if (!cols.ok) { return { ok: false, kind: "ORDERS", file, errors: [], message: `The orders file is missing the column(s): ${cols.missing.join(", ")}.` }; }
      continue;
    }
    if (!cols || !cols.ok || blank(cells)) continue;
    rows++;
    const c = cols.cols;
    const date = parseHistoryOrderDate(cells[c.date]);
    if (!date.ok) { bad(n, `DATE_${date.reason}`); continue; }
    const total = typeof cells[c.total] === "number" ? (cells[c.total] as number) : Number(text(cells[c.total]).replace(/,/g, ""));
    if (!Number.isFinite(total)) { bad(n, "TOTAL_NOT_A_NUMBER"); continue; }
    const inv = text(cells[c.invoice]);
    if (inv === "") { bad(n, "NO_INVOICE"); continue; }
    const phone = normalizePhone(text(cells[c.phone]));
    const rec: StagedOrder = {
      n, inv, at: date.date.toISOString(), ph: phone.status === "VALID" ? phone.e164 : null, phRaw: text(cells[c.phone]).slice(0, 4), tot: total,
      os: text(cells[c.orderStatus]), ss: text(cells[c.shippingStatus]), ops: c.opsStatus === undefined ? "" : text(cells[c.opsStatus]),
      name: c.customer === undefined ? null : textOrNull(cells[c.customer]), city: c.city === undefined ? null : textOrNull(cells[c.city]),
      addr: c.address === undefined ? null : textOrNull(cells[c.address]), prod: c.products === undefined ? null : textOrNull(cells[c.products]),
      courier: c.courier === undefined ? null : textOrNull(cells[c.courier]), pay: c.payment === undefined ? null : textOrNull(cells[c.payment]),
    };
    if (seen.has(inv)) duplicatesDropped++; // the later row stays: the importer keeps the last one it reads
    seen.add(inv);
    writers.write(monthKeyOf(date.date), rec);
    staged++;
  }
  await writers.close();
  if (errors.length > 0) {
    writers.remove();
    return { ok: false, kind: "ORDERS", file, errors, message: "Some rows are not in the expected format (orders: YYYY-MM-DD HH:mm, numeric Total, an Invoice). The whole file is refused; nothing was kept." };
  }
  return { ok: true, kind: "ORDERS", file, sha256, layout: "orders", rows, staged, months: writers.counts, skipped: {}, duplicatesDropped };
}

// ---------------------------------------------------------------- calls

export type StagedCall = {
  n: number; at: string; ph: string; dir: "OUTBOUND" | "INBOUND"; res: "CONNECTED" | "BUSY" | "NO_ANSWER"; dropped: boolean;
  dur: number | null; ans: number | null; agent: string; ak: string; ext: string | null; inv: string | null; file: "BIG" | "SMALL"; dk: string;
};

export async function stageCallFile(file: string, outDir: string, prefix: string): Promise<StageManifest | StageRefused> {
  const errors: StageError[] = [];
  const bad = (row: number, code: string) => { if (errors.length < 50) errors.push({ row, code }); };
  const sha256 = await sha256OfFile(file);
  const writers = new MonthWriters(outDir, prefix);
  const skipped: Record<string, number> = {};
  const skip = (r: string) => { skipped[r] = (skipped[r] ?? 0) + 1; };
  const agents: NonNullable<StageManifest["agents"]> = {};
  const seen = new Set<string>();
  let cols: CallColumns | null = null;
  let layoutName = "";
  let rows = 0, staged = 0, duplicatesDropped = 0;

  // The newest report needs its first rows to find the layout, so the first 60 rows are buffered.
  const head: { n: number; cells: Cells }[] = [];
  let isSmall: boolean | null = null; // the newest report starts with ONE title cell; the big file starts with its column names
  const handle = (n: number, cells: Cells) => {
    if (!cols || blank(cells)) return;
    rows++;
    const type = cells[cols.type], disp = cells[cols.disp];
    const m = mapCall(type, disp);
    if (!m.keep) { skip((m as { reason: CallSkip }).reason); if (m.reason === "UNKNOWN") bad(n, `UNKNOWN_${m.word ?? ""}`.slice(0, 40)); return; }
    const date = parseHistoryCallDate(cells[cols.start]);
    if (!date.ok) { bad(n, `DATE_${date.reason}`); return; }
    const phone = normalizePhone(text(cells[cols.phone]));
    if (phone.status !== "VALID") { skip("BAD_PHONE"); return; }
    const agentRaw = text(cells[cols.agent]);
    const ak = normaliseAgentName(agentRaw);
    const dk = callDedupeKey({ file: cols.file, externalId: cols.externalId === null ? null : text(cells[cols.externalId]), phoneE164: phone.e164, calledAt: date.date, agentKey: ak });
    if (seen.has(dk)) { duplicatesDropped++; return; }
    seen.add(dk);
    if (ak !== "") {
      const a = (agents[ak] ??= { spellings: [], count: 0, first: "9999", last: "0000" });
      if (!a.spellings.includes(agentRaw) && a.spellings.length < 8) a.spellings.push(agentRaw);
      a.count++;
      const iso = date.date.toISOString();
      if (iso < a.first) a.first = iso;
      if (iso > a.last) a.last = iso;
    }
    const invoice = cols.orderId === null ? null : textOrNull(cells[cols.orderId]);
    const rec: StagedCall = {
      n, at: date.date.toISOString(), ph: phone.e164, dir: m.direction, res: m.result, dropped: m.dropped,
      dur: cols.durationSecs === null ? null : parseDurationSecs(cells[cols.durationSecs]), ans: cols.answeredSecs === null ? null : parseDurationSecs(cells[cols.answeredSecs]),
      agent: agentRaw, ak, ext: cols.externalId === null ? null : textOrNull(cells[cols.externalId]), inv: invoice, file: cols.file, dk,
    };
    writers.write(monthKeyOf(date.date), rec);
    staged++;
  };

  for await (const { n, cells } of readRows(file)) {
    if (cols) { handle(n, cells); continue; }
    if (isSmall === null) isSmall = cells.filter((v) => v !== null && v !== undefined && String(v).trim() !== "").length === 1;
    if (!isSmall) {
      const r = detectBigCallLayout(cells);
      if (!r.ok) return { ok: false, kind: "CALLS", file, errors: [], message: r.error };
      cols = r.cols; layoutName = "big";
      continue;
    }
    head.push({ n, cells });
    if (head.length === 60) {
      const r = detectSmallCallLayout(head.map((h) => h.cells));
      if (!r.ok) return { ok: false, kind: "CALLS", file, errors: [], message: r.error };
      cols = r.cols; layoutName = `report-${r.cols.layout?.toLowerCase()}`;
      for (const h of head.slice(2)) handle(h.n, h.cells);
    }
  }
  if (!cols && head.length > 0) {
    const r = detectSmallCallLayout(head.map((h) => h.cells));
    if (!r.ok) return { ok: false, kind: "CALLS", file, errors: [], message: r.error };
    cols = r.cols; layoutName = `report-${r.cols.layout?.toLowerCase()}`;
    for (const h of head.slice(2)) handle(h.n, h.cells);
  }
  await writers.close();
  if (errors.length > 0) {
    writers.remove();
    return { ok: false, kind: "CALLS", file, errors, message: "Some call rows are not in the expected format (day-first dates DD-MM-YYYY HH:mm, known call types and results). The whole file is refused; nothing was kept." };
  }
  return { ok: true, kind: "CALLS", file, sha256, layout: layoutName, rows, staged, months: writers.counts, skipped, duplicatesDropped, agents };
}

// One staged month file, line by line.
export async function* readStaged<T>(dir: string, prefix: string, month: string): AsyncGenerator<T> {
  const f = path.join(dir, `${prefix}-${month}.ndjson`);
  if (!fs.existsSync(f)) return;
  for await (const line of createInterface({ input: fs.createReadStream(f), crlfDelay: Infinity })) if (line) yield JSON.parse(line) as T;
}
