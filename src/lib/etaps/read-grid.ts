// The only place that touches the spreadsheet library. Opens an .xlsx file and returns plain cells:
// the header row and the data rows. Everything else in src/lib/etaps works on these arrays, so it is
// tested without files. (docs/PLAN.md section 5.1: one sheet, header in row 1, no merged cells, size caps.)

import ExcelJS from "exceljs";
import { issue, type EtapsIssue } from "@/lib/etaps/issue";

export type Grid = { sheetName: string; headers: unknown[]; dataRows: unknown[][] };
export type GridResult = { ok: true; grid: Grid } | { ok: false; errors: EtapsIssue[] };

export type GridLimits = { maxBytes?: number; maxRows?: number };

// Flattens the shapes exceljs uses for a cell into plain text, number, date or null.
export function cellValue(value: ExcelJS.CellValue | undefined): unknown {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value;
  if (typeof value === "object") {
    const v = value as unknown as Record<string, unknown>;
    if (Array.isArray(v.richText)) return (v.richText as { text: string }[]).map((part) => part.text).join("");
    if ("result" in v) return cellValue(v.result as ExcelJS.CellValue);
    if ("text" in v) return cellValue(v.text as ExcelJS.CellValue);
    if ("error" in v) return String(v.error);
    return null;
  }
  return value;
}

export async function readXlsxGrid(data: Uint8Array | ArrayBuffer, limits: GridLimits = {}): Promise<GridResult> {
  const maxBytes = limits.maxBytes ?? 10 * 1024 * 1024;
  const maxRows = limits.maxRows ?? 50_000;
  if (data.byteLength > maxBytes) {
    return { ok: false, errors: [issue("ERROR", "FILE_TOO_LARGE", `The file is larger than ${Math.round(maxBytes / 1024 / 1024)} MB.`)] };
  }

  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(Buffer.from(data instanceof ArrayBuffer ? new Uint8Array(data) : data) as unknown as ExcelJS.Buffer);
  } catch {
    return { ok: false, errors: [issue("ERROR", "NOT_XLSX", "The file could not be opened as an Excel .xlsx file.")] };
  }

  if (workbook.worksheets.length !== 1) {
    return { ok: false, errors: [issue("ERROR", "SHEET_COUNT", `The file must have exactly one sheet; it has ${workbook.worksheets.length}.`)] };
  }
  const sheet = workbook.worksheets[0];

  const merges = (sheet.model as { merges?: string[] }).merges ?? [];
  if (merges.length > 0) {
    return { ok: false, errors: [issue("ERROR", "MERGED_CELLS", "The sheet has merged cells. Reports must be a plain table with the header in row 1.")] };
  }
  if (sheet.rowCount - 1 > maxRows) {
    return { ok: false, errors: [issue("ERROR", "TOO_MANY_ROWS", `The file has ${sheet.rowCount - 1} rows; the limit is ${maxRows}.`)] };
  }

  const width = sheet.columnCount;
  const rowValues = (rowNumber: number): unknown[] => {
    const row = sheet.getRow(rowNumber);
    const out: unknown[] = [];
    for (let c = 1; c <= width; c++) out.push(cellValue(row.getCell(c).value));
    return out;
  };

  const headers = rowValues(1);
  if (headers.every((h) => h === null || String(h).trim() === "")) {
    return { ok: false, errors: [issue("ERROR", "NO_HEADER", "Row 1 is empty. The column names must be in the first row.")] };
  }
  const dataRows: unknown[][] = [];
  for (let r = 2; r <= sheet.rowCount; r++) dataRows.push(rowValues(r));
  return { ok: true, grid: { sheetName: sheet.name, headers, dataRows } };
}
