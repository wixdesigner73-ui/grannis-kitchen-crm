// The only place that touches the spreadsheet library. Opens an .xlsx file and returns plain cells:
// the header row and the data rows. Everything else in src/lib/etaps works on these arrays, so it is
// tested without files. (docs/PLAN.md section 5.1: one sheet, header in row 1, no merged cells, size caps.)
//
// The file is READ ROW BY ROW (exceljs streaming reader), not loaded whole: measured in T8a-2, a
// 50,000-row file needed 660-836 MB with the whole-workbook reader and 290-330 MB when streaming, and
// the streaming reader stops as soon as the row cap is passed. Before reading, zip-inspect.ts checks
// the declared and real unpacked sizes and finds merged cells (the streaming reader ignores them).

import { Readable } from "node:stream";
import ExcelJS from "exceljs";
import { issue, type EtapsIssue } from "@/lib/etaps/issue";
import { inspectXlsxZip, reorderZipForStreaming } from "@/lib/etaps/zip-inspect";

export type Grid = { sheetName: string; headers: unknown[]; dataRows: unknown[][] };
export type GridResult = { ok: true; grid: Grid } | { ok: false; errors: EtapsIssue[] };

export type GridLimits = { maxBytes?: number; maxRows?: number; maxUncompressedBytes?: number };

const YIELD_EVERY = 1000;
export const yieldToEventLoop = () => new Promise<void>((resolve) => setImmediate(resolve));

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

class RowLimitError extends Error {}

export async function readXlsxGrid(data: Uint8Array | ArrayBuffer, limits: GridLimits = {}): Promise<GridResult> {
  const maxBytes = limits.maxBytes ?? 5 * 1024 * 1024;
  const maxRows = limits.maxRows ?? 20_000;
  const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : data;

  if (bytes.byteLength > maxBytes) {
    return { ok: false, errors: [issue("ERROR", "FILE_TOO_LARGE", `The file is larger than ${Math.round(maxBytes / 1024 / 1024)} MB.`)] };
  }

  const inspection = await inspectXlsxZip(bytes, { maxUncompressedBytes: limits.maxUncompressedBytes });
  if (!inspection.ok) return { ok: false, errors: inspection.errors };
  if (inspection.worksheetCount !== 1) {
    return { ok: false, errors: [issue("ERROR", "SHEET_COUNT", `The file must have exactly one sheet; it has ${inspection.worksheetCount}.`)] };
  }
  if (inspection.hasMergedCells) {
    return { ok: false, errors: [issue("ERROR", "MERGED_CELLS", "The sheet has merged cells. Reports must be a plain table with the header in row 1.")] };
  }

  // the parts are put in the order the streaming reader needs (it would otherwise crash or write a temp file)
  const ordered = reorderZipForStreaming(bytes);
  if (!ordered) return { ok: false, errors: [issue("ERROR", "NOT_XLSX", "The file could not be opened as an Excel .xlsx file.")] };

  const reader = new ExcelJS.stream.xlsx.WorkbookReader(Readable.from(Buffer.from(ordered)), {
    sharedStrings: "cache",
    hyperlinks: "ignore",
    styles: "cache", // needed to tell Excel date cells from plain numbers
    worksheets: "emit",
    entries: "ignore",
  });

  let headers: unknown[] | null = null;
  const dataRows: unknown[][] = [];
  let sheetName = "Sheet1";
  let noHeader = false;
  try {
    let seen = 0;
    for await (const sheet of reader) {
      sheetName = (sheet as unknown as { name?: string }).name ?? sheetName;
      let lastRow = 1;
      for await (const row of sheet as unknown as AsyncIterable<ExcelJS.Row>) {
        const values = (row.values as ExcelJS.CellValue[]).slice(1).map(cellValue);
        if (headers === null) {
          if (row.number !== 1 || values.every((h) => h === null || String(h).trim() === "")) {
            noHeader = true;
            break;
          }
          headers = values;
          lastRow = 1;
          continue;
        }
        // rows the file does not store (blank rows) still take a row number, so error messages match Excel
        for (let gap = lastRow + 1; gap < row.number; gap++) {
          dataRows.push(headers.map(() => null));
          if (dataRows.length > maxRows) throw new RowLimitError();
        }
        while (values.length < headers.length) values.push(null);
        dataRows.push(values.slice(0, headers.length));
        lastRow = row.number;
        if (dataRows.length > maxRows) throw new RowLimitError();
        if (++seen % YIELD_EVERY === 0) await yieldToEventLoop();
      }
      break; // exactly one sheet was verified above
    }
  } catch (error) {
    if (error instanceof RowLimitError) {
      return { ok: false, errors: [issue("ERROR", "TOO_MANY_ROWS", `The file has more than ${maxRows} rows, which is the limit.`)] };
    }
    return { ok: false, errors: [issue("ERROR", "NOT_XLSX", "The file could not be opened as an Excel .xlsx file.")] };
  }

  if (noHeader || headers === null) {
    return { ok: false, errors: [issue("ERROR", "NO_HEADER", "Row 1 is empty. The column names must be in the first row.")] };
  }
  return { ok: true, grid: { sheetName, headers, dataRows } };
}
