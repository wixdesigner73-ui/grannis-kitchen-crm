import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { cellValue, readXlsxGrid } from "@/lib/etaps/read-grid";

async function xlsx(build: (wb: ExcelJS.Workbook) => void): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  build(wb);
  return new Uint8Array(await wb.xlsx.writeBuffer());
}

describe("cellValue", () => {
  it("passes plain values through", () => {
    expect(cellValue("a")).toBe("a");
    expect(cellValue(5)).toBe(5);
    expect(cellValue(null)).toBeNull();
    expect(cellValue(undefined)).toBeNull();
  });
  it("flattens rich text, formulas and links", () => {
    expect(cellValue({ richText: [{ text: "10/16/" }, { text: "2026 14:35" }] })).toBe("10/16/2026 14:35");
    expect(cellValue({ formula: "A1", result: 7 })).toBe(7);
    expect(cellValue({ text: "link", hyperlink: "http://x.test" })).toBe("link");
  });
  it("keeps dates as dates", () => {
    const d = new Date(Date.UTC(2026, 9, 16));
    expect(cellValue(d)).toBe(d);
  });
});

describe("readXlsxGrid", () => {
  it("reads the header and the data rows of a one-sheet file", async () => {
    const data = await xlsx((wb) => {
      const ws = wb.addWorksheet("Sheet1");
      ws.addRow(["#Invoice", "Date", "Total amount"]);
      ws.addRow(["#124500", "10/16/2026 14:35", 2750]);
      ws.addRow(["2026/11444", "10/16/2026 15:00", "-"]);
    });
    const result = await readXlsxGrid(data);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.grid.sheetName).toBe("Sheet1");
    expect(result.grid.headers).toEqual(["#Invoice", "Date", "Total amount"]);
    expect(result.grid.dataRows).toEqual([
      ["#124500", "10/16/2026 14:35", 2750],
      ["2026/11444", "10/16/2026 15:00", "-"],
    ]);
  });

  it("returns real Excel date cells as dates", async () => {
    const data = await xlsx((wb) => {
      const ws = wb.addWorksheet("S");
      ws.addRow(["Date"]);
      ws.addRow([new Date(Date.UTC(2026, 9, 16, 14, 35))]);
    });
    const result = await readXlsxGrid(data);
    expect(result.ok && result.grid.dataRows[0][0]).toBeInstanceOf(Date);
  });

  it("accepts an ArrayBuffer too", async () => {
    const data = await xlsx((wb) => {
      wb.addWorksheet("S").addRow(["A"]);
    });
    const buffer = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
    expect((await readXlsxGrid(buffer)).ok).toBe(true);
  });

  it("refuses a file with two sheets", async () => {
    const data = await xlsx((wb) => {
      wb.addWorksheet("One").addRow(["A"]);
      wb.addWorksheet("Two").addRow(["A"]);
    });
    const result = await readXlsxGrid(data);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors[0].code).toBe("SHEET_COUNT");
  });

  it("refuses merged cells", async () => {
    const data = await xlsx((wb) => {
      const ws = wb.addWorksheet("S");
      ws.addRow(["A", "B"]);
      ws.addRow(["x", "y"]);
      ws.mergeCells("A2:B2");
    });
    const result = await readXlsxGrid(data);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors[0].code).toBe("MERGED_CELLS");
  });

  it("refuses an empty first row", async () => {
    const data = await xlsx((wb) => {
      const ws = wb.addWorksheet("S");
      ws.addRow([]);
      ws.addRow(["x"]);
    });
    const result = await readXlsxGrid(data);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors[0].code).toBe("NO_HEADER");
  });

  it("keeps Excel's row numbers when blank rows are in between", async () => {
    const data = await xlsx((wb) => {
      const ws = wb.addWorksheet("S");
      ws.addRow(["A", "B"]);
      ws.addRow(["a1", "b1"]);
      ws.getRow(5).values = ["a4", "b4"]; // rows 3 and 4 are not stored in the file
      ws.getRow(5).commit?.();
    });
    const result = await readXlsxGrid(data);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.grid.dataRows).toEqual([["a1", "b1"], [null, null], [null, null], ["a4", "b4"]]);
  });

  it("pads short rows to the header width", async () => {
    const data = await xlsx((wb) => {
      const ws = wb.addWorksheet("S");
      ws.addRow(["A", "B", "C"]);
      ws.addRow(["only"]);
    });
    const result = await readXlsxGrid(data);
    expect(result.ok && result.grid.dataRows[0]).toEqual(["only", null, null]);
  });

  it("stops reading as soon as the row cap is passed", async () => {
    const data = await xlsx((wb) => {
      const ws = wb.addWorksheet("S");
      ws.addRow(["A"]);
      for (let i = 0; i < 2000; i++) ws.addRow([i]);
    });
    const result = await readXlsxGrid(data, { maxRows: 1500 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors[0].code).toBe("TOO_MANY_ROWS");
    expect((await readXlsxGrid(data, { maxRows: 2000 })).ok).toBe(true);
  });

  it("refuses a file that would unpack to more than the limit", async () => {
    const data = await xlsx((wb) => {
      const ws = wb.addWorksheet("S");
      ws.addRow(["A"]);
      for (let i = 0; i < 500; i++) ws.addRow(["x".repeat(100)]);
    });
    const result = await readXlsxGrid(data, { maxUncompressedBytes: 5_000 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors[0].code).toBe("ZIP_TOO_LARGE");
  });

  it("refuses a file that is too large", async () => {
    const data = await xlsx((wb) => {
      wb.addWorksheet("S").addRow(["A"]);
    });
    const result = await readXlsxGrid(data, { maxBytes: 100 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors[0].code).toBe("FILE_TOO_LARGE");
  });

  it("refuses too many rows", async () => {
    const data = await xlsx((wb) => {
      const ws = wb.addWorksheet("S");
      ws.addRow(["A"]);
      for (let i = 0; i < 5; i++) ws.addRow([i]);
    });
    const result = await readXlsxGrid(data, { maxRows: 3 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors[0].code).toBe("TOO_MANY_ROWS");
  });

  it("says plainly when the file is not an xlsx file", async () => {
    const result = await readXlsxGrid(new TextEncoder().encode("name,phone\nA,0300-1234567\n"));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors[0].code).toBe("NOT_XLSX");
  });
});
