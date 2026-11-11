// A .csv upload read into the same plain grid as an .xlsx one (header row, then data rows). The real etaps daily export is a CSV.
// The whole text is parsed in memory, so the caller has already checked the size and the row cap applies here too.

import { parse } from "csv-parse/sync";
import { issue, type EtapsIssue } from "@/lib/etaps/issue";
import type { GridResult } from "@/lib/etaps/read-grid";

export function readCsvGrid(data: Uint8Array, limits: { maxBytes?: number; maxRows?: number } = {}): GridResult {
  const maxBytes = limits.maxBytes ?? 5 * 1024 * 1024;
  const maxRows = limits.maxRows ?? 20_000;
  if (data.byteLength > maxBytes) return { ok: false, errors: [issue("ERROR", "FILE_TOO_LARGE", `The file is larger than ${Math.round(maxBytes / 1024 / 1024)} MB.`)] };
  let rows: string[][];
  try {
    rows = parse(Buffer.from(data), { bom: true, relax_column_count: true, skip_empty_lines: true }) as string[][];
  } catch {
    return { ok: false, errors: [issue("ERROR", "NOT_CSV", "The file could not be read as a CSV file.")] as EtapsIssue[] };
  }
  if (rows.length === 0) return { ok: false, errors: [issue("ERROR", "NO_HEADER", "The file is empty.")] };
  if (rows.length - 1 > maxRows) return { ok: false, errors: [issue("ERROR", "TOO_MANY_ROWS", `The file has more than ${maxRows} rows.`)] };
  return { ok: true, grid: { sheetName: "csv", headers: rows[0], dataRows: rows.slice(1) } };
}
