// A cheap safety look inside an .xlsx (a zip file) BEFORE the spreadsheet library reads it.
// 1. The sizes the zip declares must be reasonable (a small file that unpacks to gigabytes is refused).
// 2. Each entry is inflated once into a counter (nothing is kept) to prove the declared size is true,
//    so a lying header cannot exhaust memory later.
// 3. The sheets are counted, and merged cells are found. The streaming reader of the spreadsheet library
//    ignores merged cells, so this is where that check lives (docs/PLAN.md 5.1).
// Pure code over bytes; only node:zlib is used.

import { createInflateRaw } from "node:zlib";
import { issue, type EtapsIssue } from "@/lib/etaps/issue";

export type ZipLimits = {
  maxUncompressedBytes?: number; // all entries together, as declared (default 120 MB)
  maxEntries?: number; // default 200
};

export type ZipInspection =
  | { ok: true; worksheetCount: number; hasMergedCells: boolean; totalUncompressedBytes: number }
  | { ok: false; errors: EtapsIssue[] };

type Entry = {
  name: string;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  localOffset: number;
  crc: number;
  flags: number;
  time: number;
  date: number;
};

const NOT_XLSX = (): ZipInspection => ({ ok: false, errors: [issue("ERROR", "NOT_XLSX", "The file could not be opened as an Excel .xlsx file.")] });

const u16 = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8);
const u32 = (b: Uint8Array, o: number) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

function readEntries(bytes: Uint8Array): Entry[] | null {
  // end-of-central-directory record: the last 22 bytes, or up to 64 KB earlier when there is a comment
  const from = Math.max(0, bytes.length - 22 - 0xffff);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= from; i--) {
    if (u32(bytes, i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return null;
  const count = u16(bytes, eocd + 10);
  const dirSize = u32(bytes, eocd + 12);
  const dirOffset = u32(bytes, eocd + 16);
  if (count === 0xffff || dirSize === 0xffffffff || dirOffset === 0xffffffff) return null; // zip64: not an ordinary report file
  if (dirOffset + dirSize > bytes.length) return null;

  const entries: Entry[] = [];
  let p = dirOffset;
  for (let n = 0; n < count; n++) {
    if (p + 46 > bytes.length || u32(bytes, p) !== 0x02014b50) return null;
    const nameLength = u16(bytes, p + 28);
    const extraLength = u16(bytes, p + 30);
    const commentLength = u16(bytes, p + 32);
    if (p + 46 + nameLength > bytes.length) return null;
    entries.push({
      name: new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nameLength)),
      method: u16(bytes, p + 10),
      compressedSize: u32(bytes, p + 20),
      uncompressedSize: u32(bytes, p + 24),
      localOffset: u32(bytes, p + 42),
      crc: u32(bytes, p + 16),
      flags: u16(bytes, p + 8),
      time: u16(bytes, p + 12),
      date: u16(bytes, p + 14),
    });
    p += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

function dataOf(bytes: Uint8Array, entry: Entry): Uint8Array | null {
  const o = entry.localOffset;
  if (o + 30 > bytes.length || u32(bytes, o) !== 0x04034b50) return null;
  const start = o + 30 + u16(bytes, o + 26) + u16(bytes, o + 28);
  const end = start + entry.compressedSize;
  return end <= bytes.length ? bytes.subarray(start, end) : null;
}

// Inflates one entry into a counter. Returns the real size, whether "<mergeCell " was seen, and whether
// the entry tried to grow beyond what the zip declared.
async function scanEntry(data: Uint8Array, entry: Entry, searchMerges: boolean): Promise<{ size: number; merged: boolean; lied: boolean } | null> {
  if (entry.method === 0) {
    return { size: data.length, merged: searchMerges && Buffer.from(data).includes("<mergeCell "), lied: data.length > entry.uncompressedSize };
  }
  if (entry.method !== 8) return null;
  return new Promise((resolve) => {
    const inflate = createInflateRaw();
    let size = 0;
    let merged = false;
    let carry = "";
    let done = false;
    const finish = (value: { size: number; merged: boolean; lied: boolean } | null) => {
      if (done) return;
      done = true;
      inflate.destroy();
      resolve(value);
    };
    inflate.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > entry.uncompressedSize) return finish({ size, merged, lied: true });
      if (searchMerges && !merged) {
        const text = carry + chunk.toString("latin1");
        if (text.includes("<mergeCell ")) merged = true;
        carry = text.slice(-12);
      }
    });
    inflate.on("end", () => finish({ size, merged, lied: size !== entry.uncompressedSize }));
    inflate.on("error", () => finish(null));
    inflate.end(Buffer.from(data));
  });
}

// ---- putting the parts in the order the streaming reader needs ----------------------------------------------
// The streaming reader of the spreadsheet library only works in one pass when the zip lists the workbook, its
// relationships, the styles and the shared strings BEFORE the sheets. Files written by some tools (and by the
// library itself) list the sheets first; the reader then crashes or copies the sheet to a temporary file on disk.
// So the zip is rebuilt in memory with the parts in a safe order (compressed bytes are copied unchanged), and
// an empty shared-strings part is added when a file has none. Parts a report never needs are dropped.

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const EMPTY_SST = new TextEncoder().encode('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="0" uniqueCount="0"/>');

function streamingRank(name: string): number {
  if (name === "[Content_Types].xml") return 0;
  if (name === "_rels/.rels") return 1;
  if (name === "xl/workbook.xml") return 2;
  if (name === "xl/_rels/workbook.xml.rels") return 3;
  if (name === "xl/styles.xml") return 4;
  if (name === "xl/sharedStrings.xml") return 5;
  if (/^xl\/worksheets\/[^/]+\.xml$/.test(name)) return 8;
  if (/^xl\/worksheets\/_rels\//.test(name)) return 9;
  return 6;
}

export function reorderZipForStreaming(bytes: Uint8Array): Uint8Array | null {
  const entries = readEntries(bytes);
  if (!entries) return null;
  const keep = entries.filter((e) => !e.name.endsWith("/") && (e.name === "[Content_Types].xml" || e.name === "_rels/.rels" || e.name.startsWith("xl/")));
  const names = new Set(keep.map((e) => e.name));
  if (!names.has("xl/workbook.xml") || !names.has("xl/_rels/workbook.xml.rels")) return null;
  keep.sort((a, b) => streamingRank(a.name) - streamingRank(b.name));

  type Part = { name: Uint8Array; method: number; crc: number; flags: number; time: number; date: number; compressed: Uint8Array; uncompressedSize: number };
  const parts: Part[] = [];
  const encoder = new TextEncoder();
  for (const e of keep) {
    if (e.name === "xl/worksheets/sheet1.xml" && !names.has("xl/sharedStrings.xml")) {
      parts.push({ name: encoder.encode("xl/sharedStrings.xml"), method: 0, crc: crc32(EMPTY_SST), flags: 0x0800, time: 0, date: 0x21, compressed: EMPTY_SST, uncompressedSize: EMPTY_SST.length });
      names.add("xl/sharedStrings.xml");
    }
    const data = dataOf(bytes, e);
    if (!data) return null;
    parts.push({ name: encoder.encode(e.name), method: e.method, crc: e.crc, flags: e.flags & 0x0800, time: e.time, date: e.date, compressed: data, uncompressedSize: e.uncompressedSize });
  }
  if (!names.has("xl/sharedStrings.xml")) {
    // no sheet1.xml at all: put the empty strings part before everything that comes after the styles
    const at = parts.findIndex((p) => streamingRank(new TextDecoder().decode(p.name)) > 5);
    const sst: Part = { name: encoder.encode("xl/sharedStrings.xml"), method: 0, crc: crc32(EMPTY_SST), flags: 0x0800, time: 0, date: 0x21, compressed: EMPTY_SST, uncompressedSize: EMPTY_SST.length };
    parts.splice(at < 0 ? parts.length : at, 0, sst);
  }

  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  const put16 = (b: Uint8Array, o: number, v: number) => {
    b[o] = v & 0xff;
    b[o + 1] = (v >>> 8) & 0xff;
  };
  const put32 = (b: Uint8Array, o: number, v: number) => {
    put16(b, o, v & 0xffff);
    put16(b, o + 2, (v >>> 16) & 0xffff);
  };
  for (const p of parts) {
    const local = new Uint8Array(30);
    put32(local, 0, 0x04034b50);
    put16(local, 4, 20);
    put16(local, 6, p.flags);
    put16(local, 8, p.method);
    put16(local, 10, p.time);
    put16(local, 12, p.date);
    put32(local, 14, p.crc);
    put32(local, 18, p.compressed.length);
    put32(local, 22, p.uncompressedSize);
    put16(local, 26, p.name.length);
    chunks.push(local, p.name, p.compressed);
    const dir = new Uint8Array(46);
    put32(dir, 0, 0x02014b50);
    put16(dir, 4, 20);
    put16(dir, 6, 20);
    put16(dir, 8, p.flags);
    put16(dir, 10, p.method);
    put16(dir, 12, p.time);
    put16(dir, 14, p.date);
    put32(dir, 16, p.crc);
    put32(dir, 20, p.compressed.length);
    put32(dir, 24, p.uncompressedSize);
    put16(dir, 28, p.name.length);
    put32(dir, 42, offset);
    central.push(dir, p.name);
    offset += 30 + p.name.length + p.compressed.length;
  }
  const directorySize = central.reduce((n, c) => n + c.length, 0);
  const end = new Uint8Array(22);
  put32(end, 0, 0x06054b50);
  put16(end, 8, parts.length);
  put16(end, 10, parts.length);
  put32(end, 12, directorySize);
  put32(end, 16, offset);

  const out = new Uint8Array(offset + directorySize + 22);
  let at = 0;
  for (const c of [...chunks, ...central, end]) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

export async function inspectXlsxZip(bytes: Uint8Array, limits: ZipLimits = {}): Promise<ZipInspection> {
  const maxUncompressed = limits.maxUncompressedBytes ?? 120 * 1024 * 1024;
  const maxEntries = limits.maxEntries ?? 200;

  const entries = readEntries(bytes);
  if (!entries) return NOT_XLSX();
  const names = new Set(entries.map((e) => e.name));
  if (!names.has("[Content_Types].xml") || !names.has("xl/workbook.xml")) return NOT_XLSX();
  if (entries.length > maxEntries) {
    return { ok: false, errors: [issue("ERROR", "ZIP_TOO_COMPLEX", `The file holds ${entries.length} parts, which is more than a report should.`)] };
  }

  const declared = entries.reduce((sum, e) => sum + e.uncompressedSize, 0);
  if (declared > maxUncompressed) {
    return { ok: false, errors: [issue("ERROR", "ZIP_TOO_LARGE", `The file would unpack to ${Math.round(declared / 1024 / 1024)} MB, which is more than a report should.`)] };
  }

  let worksheetCount = 0;
  let hasMergedCells = false;
  for (const entry of entries) {
    const isSheet = /^xl\/worksheets\/[^/]+\.xml$/.test(entry.name);
    if (isSheet) worksheetCount++;
    if (entry.name.endsWith("/") || !entry.name.startsWith("xl/") || !entry.name.endsWith(".xml")) continue; // media, rels and so on are never read
    const data = dataOf(bytes, entry);
    if (!data) return NOT_XLSX();
    const scanned = await scanEntry(data, entry, isSheet);
    if (!scanned) return NOT_XLSX();
    if (scanned.lied) {
      return { ok: false, errors: [issue("ERROR", "ZIP_SIZE_MISMATCH", "The file's declared sizes do not match its contents, so it was not opened.")] };
    }
    if (scanned.merged) hasMergedCells = true;
  }
  return { ok: true, worksheetCount, hasMergedCells, totalUncompressedBytes: declared };
}
