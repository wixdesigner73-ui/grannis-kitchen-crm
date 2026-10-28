import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { buildCsv, buildXlsx, fileNameFor } from "@/lib/whatsapp/file";
import { DEFAULT_LAYOUT, type MessageFields } from "@/lib/whatsapp/layout";

const row = (over: Partial<MessageFields> = {}): MessageFields => ({ phoneE164: "+923001234567", phoneLocal: "0300-1234567", firstName: "Ali", fullName: "Ali Khan", customerId: "c1", lastProduct: null, dueOn: null, ...over });

describe("file", () => {
  it("CSV has a BOM, CRLF lines, and keeps the + on phones", () => {
    const csv = buildCsv(DEFAULT_LAYOUT, [row(), row({ customerId: "c2" })]);
    expect(csv.startsWith("﻿Phone,Name,Customer ID,Template\r\n")).toBe(true);
    expect(csv).toContain("+923001234567,Ali,c1,reorder_reminder\r\n");
    expect(csv.split("\r\n")).toHaveLength(4);
  });
  it("defuses formulas in text columns but not phones", () => {
    const csv = buildCsv(DEFAULT_LAYOUT, [row({ firstName: "=HYPERLINK(1)" })]);
    expect(csv).toContain("+923001234567,");
    expect(csv).not.toMatch(/,=HYPERLINK/);
  });
  it("quotes commas and quotes", () => {
    const csv = buildCsv(DEFAULT_LAYOUT, [row({ firstName: 'A, "B"' })]);
    expect(csv).toContain('"A, ""B"""');
  });
  it("an empty batch is just the header", () => {
    expect(buildCsv(DEFAULT_LAYOUT, [])).toBe("﻿Phone,Name,Customer ID,Template\r\n");
  });
  it("XLSX has the header, rows and text phones", async () => {
    const bytes = await buildXlsx({ ...DEFAULT_LAYOUT, format: "XLSX" }, [row(), row({ firstName: "-x" })]);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(bytes as unknown as ArrayBuffer);
    const ws = wb.worksheets[0];
    expect(ws.getRow(1).values).toEqual([undefined, "Phone", "Name", "Customer ID", "Template"]);
    expect(ws.getRow(2).getCell(1).value).toBe("+923001234567");
    expect(ws.getRow(3).getCell(2).value).toBe("'-x");
    expect(ws.rowCount).toBe(3);
  });
  it("file names", () => {
    expect(fileNameFor("2026-10-28", "CSV")).toBe("whatsapp-2026-10-28.csv");
    expect(fileNameFor("2026-10-28", "XLSX")).toBe("whatsapp-2026-10-28.xlsx");
  });
});
