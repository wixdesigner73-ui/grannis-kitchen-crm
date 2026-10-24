import { deflateRawSync } from "node:zlib";
import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { crc32, inspectXlsxZip, reorderZipForStreaming } from "@/lib/etaps/zip-inspect";

async function xlsx(build: (wb: ExcelJS.Workbook) => void): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  build(wb);
  return new Uint8Array(await wb.xlsx.writeBuffer());
}

// A hand-made zip, so a test can make the header lie about sizes.
function zip(files: { name: string; data: Buffer; declared?: number; method?: 0 | 8 }[]): Uint8Array {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const f of files) {
    const method = f.method ?? 8;
    const body = method === 8 ? deflateRawSync(f.data) : f.data;
    const name = Buffer.from(f.name);
    const declared = f.declared ?? f.data.length;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(declared, 22);
    local.writeUInt16LE(name.length, 26);
    parts.push(local, name, body);
    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0);
    dir.writeUInt16LE(method, 10);
    dir.writeUInt32LE(body.length, 20);
    dir.writeUInt32LE(declared, 24);
    dir.writeUInt16LE(name.length, 28);
    dir.writeUInt32LE(offset, 42);
    central.push(dir, name);
    offset += 30 + name.length + body.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...parts, directory, end]));
}

const base = (sheet: string, extra: { name: string; data: Buffer; declared?: number }[] = []) => [
  { name: "[Content_Types].xml", data: Buffer.from("<Types/>") },
  { name: "xl/workbook.xml", data: Buffer.from("<workbook/>") },
  { name: "xl/worksheets/sheet1.xml", data: Buffer.from(sheet) },
  ...extra,
];

describe("inspectXlsxZip: real files", () => {
  it("accepts a plain one-sheet workbook", async () => {
    const data = await xlsx((wb) => wb.addWorksheet("S").addRow(["a", "b"]));
    const r = await inspectXlsxZip(data);
    expect(r).toMatchObject({ ok: true, worksheetCount: 1, hasMergedCells: false });
  });
  it("counts two sheets", async () => {
    const data = await xlsx((wb) => {
      wb.addWorksheet("One").addRow(["a"]);
      wb.addWorksheet("Two").addRow(["a"]);
    });
    expect(await inspectXlsxZip(data)).toMatchObject({ ok: true, worksheetCount: 2 });
  });
  it("finds merged cells", async () => {
    const data = await xlsx((wb) => {
      const ws = wb.addWorksheet("S");
      ws.addRow(["a", "b"]);
      ws.addRow(["x", "y"]);
      ws.mergeCells("A2:B2");
    });
    expect(await inspectXlsxZip(data)).toMatchObject({ ok: true, hasMergedCells: true });
  });
  it("a long sheet is scanned without trouble", async () => {
    const data = await xlsx((wb) => {
      const ws = wb.addWorksheet("S");
      for (let i = 0; i < 3000; i++) ws.addRow([`row ${i}`, i, "x".repeat(40)]);
    });
    const r = await inspectXlsxZip(data);
    expect(r.ok && r.totalUncompressedBytes).toBeGreaterThan(100_000);
  });
});

describe("inspectXlsxZip: refuses", () => {
  it("text and random bytes", async () => {
    expect(await inspectXlsxZip(new TextEncoder().encode("name,phone\nA,0300-1234567\n"))).toMatchObject({ ok: false });
    expect(await inspectXlsxZip(new Uint8Array(500).fill(7))).toMatchObject({ ok: false });
    expect(await inspectXlsxZip(new Uint8Array(0))).toMatchObject({ ok: false });
  });
  it("a truncated file", async () => {
    const data = await xlsx((wb) => wb.addWorksheet("S").addRow(["a"]));
    const r = await inspectXlsxZip(data.subarray(0, Math.floor(data.length / 2)));
    expect(r.ok).toBe(false);
  });
  it("a zip that is not a workbook", async () => {
    const r = await inspectXlsxZip(zip([{ name: "hello.txt", data: Buffer.from("hi") }]));
    expect(r).toMatchObject({ ok: false });
  });
  it("a small file that declares a huge unpacked size", async () => {
    const r = await inspectXlsxZip(zip(base("<sheet/>", [{ name: "xl/sharedStrings.xml", data: Buffer.from("<sst/>"), declared: 500 * 1024 * 1024 }])));
    expect(r).toMatchObject({ ok: false, errors: [{ code: "ZIP_TOO_LARGE" }] });
  });
  it("the size limit is a parameter", async () => {
    const r = await inspectXlsxZip(zip(base("<sheet>" + "x".repeat(5000) + "</sheet>")), { maxUncompressedBytes: 1000 });
    expect(r).toMatchObject({ ok: false, errors: [{ code: "ZIP_TOO_LARGE" }] });
  });
  it("a header that lies about the size (a real bomb declares little and unpacks to much)", async () => {
    const bomb = Buffer.alloc(20 * 1024 * 1024, 0x20);
    const r = await inspectXlsxZip(zip(base("<sheet/>", [{ name: "xl/sharedStrings.xml", data: bomb, declared: 100 }])));
    expect(r).toMatchObject({ ok: false, errors: [{ code: "ZIP_SIZE_MISMATCH" }] });
  });
  it("too many parts", async () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ name: `xl/extra${i}.xml`, data: Buffer.from("<a/>") }));
    const r = await inspectXlsxZip(zip(base("<sheet/>", many)), { maxEntries: 20 });
    expect(r).toMatchObject({ ok: false, errors: [{ code: "ZIP_TOO_COMPLEX" }] });
  });
});

describe("crc32", () => {
  it("matches the standard check value", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
    expect(crc32(new Uint8Array(0))).toBe(0);
  });
});

describe("reorderZipForStreaming", () => {
  const names = (zipBytes: Uint8Array) => {
    // read the names back out of the central directory
    const out: string[] = [];
    const dv = new DataView(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength);
    const count = dv.getUint16(zipBytes.length - 22 + 10, true);
    let p = dv.getUint32(zipBytes.length - 22 + 16, true);
    for (let i = 0; i < count; i++) {
      const n = dv.getUint16(p + 28, true);
      out.push(new TextDecoder().decode(zipBytes.subarray(p + 46, p + 46 + n)));
      p += 46 + n + dv.getUint16(p + 30, true) + dv.getUint16(p + 32, true);
    }
    return out;
  };

  it("puts the workbook, styles and strings before the sheets and keeps the content", async () => {
    const files = [
      { name: "xl/worksheets/sheet1.xml", data: Buffer.from("<sheet/>") },
      { name: "[Content_Types].xml", data: Buffer.from("<Types/>") },
      { name: "xl/sharedStrings.xml", data: Buffer.from("<sst/>") },
      { name: "xl/workbook.xml", data: Buffer.from("<workbook/>") },
      { name: "xl/_rels/workbook.xml.rels", data: Buffer.from("<Relationships/>") },
      { name: "xl/styles.xml", data: Buffer.from("<styleSheet/>") },
      { name: "docProps/core.xml", data: Buffer.from("<core/>") },
    ];
    const out = reorderZipForStreaming(zip(files))!;
    expect(names(out)).toEqual(["[Content_Types].xml", "xl/workbook.xml", "xl/_rels/workbook.xml.rels", "xl/styles.xml", "xl/sharedStrings.xml", "xl/worksheets/sheet1.xml"]);
    expect(await inspectXlsxZip(out)).toMatchObject({ ok: true, worksheetCount: 1 });
  });
  it("adds an empty shared-strings part when the file has none", () => {
    const files = [
      { name: "xl/worksheets/sheet1.xml", data: Buffer.from("<sheet/>") },
      { name: "[Content_Types].xml", data: Buffer.from("<Types/>") },
      { name: "xl/workbook.xml", data: Buffer.from("<workbook/>") },
      { name: "xl/_rels/workbook.xml.rels", data: Buffer.from("<Relationships/>") },
    ];
    expect(names(reorderZipForStreaming(zip(files))!)).toContain("xl/sharedStrings.xml");
  });
  it("refuses a zip without a workbook", () => {
    expect(reorderZipForStreaming(zip([{ name: "hello.txt", data: Buffer.from("hi") }]))).toBeNull();
    expect(reorderZipForStreaming(new Uint8Array(100))).toBeNull();
  });
});

describe("inspectXlsxZip: hand-made workbook", () => {
  it("finds a merge marker split across inflate chunks", async () => {
    const pad = " ".repeat(70_000);
    const r = await inspectXlsxZip(zip(base(`<sheetData/>${pad}<mergeCells><mergeCell ref="A1:B1"/></mergeCells>`)));
    expect(r).toMatchObject({ ok: true, hasMergedCells: true });
  });
  it("a stored (uncompressed) sheet works too", async () => {
    const files = [
      { name: "[Content_Types].xml", data: Buffer.from("<Types/>") },
      { name: "xl/workbook.xml", data: Buffer.from("<workbook/>") },
      { name: "xl/worksheets/sheet1.xml", data: Buffer.from("<sheet><mergeCell ref='A1:B1'/></sheet>"), method: 0 as const },
    ];
    expect(await inspectXlsxZip(zip(files))).toMatchObject({ ok: true, hasMergedCells: true, worksheetCount: 1 });
  });
});
