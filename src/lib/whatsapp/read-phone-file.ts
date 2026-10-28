// Reads an uploaded regular-customer phone list (xlsx or CSV) into the list of phone cells. Used by the exclusion preview
// and confirm steps; both read the same bytes and must reach the same result, so the file's sha256 is returned too.

import { createHash } from "node:crypto";
import { parse } from "csv-parse/sync";
import { readXlsxGrid } from "@/lib/etaps/read-grid";
import { extractPhones } from "@/lib/whatsapp/exclusions";

export const PHONE_LIST_MAX_BYTES = 2 * 1024 * 1024;
export const PHONE_LIST_MAX_ROWS = 20_000;

export type PhoneFile = { ok: true; filename: string; sha256: string; values: unknown[] } | { ok: false; error: string };

export async function readPhoneFile(file: unknown): Promise<PhoneFile> {
  if (!(file instanceof File) || file.size === 0) return { ok: false, error: "Choose the phone list file first." };
  if (file.size > PHONE_LIST_MAX_BYTES) return { ok: false, error: "The file is larger than 2 MB. A phone list should be much smaller than that." };
  const filename = file.name.slice(0, 200);
  const lower = filename.toLowerCase();
  const bytes = new Uint8Array(await file.arrayBuffer());
  const sha256 = createHash("sha256").update(bytes).digest("hex");

  let headers: unknown[];
  let rows: unknown[][];
  if (lower.endsWith(".xlsx")) {
    const grid = await readXlsxGrid(bytes, { maxBytes: PHONE_LIST_MAX_BYTES, maxRows: PHONE_LIST_MAX_ROWS });
    if (!grid.ok) return { ok: false, error: grid.errors[0]?.message ?? "The file could not be read." };
    headers = grid.grid.headers;
    rows = grid.grid.dataRows;
  } else if (lower.endsWith(".csv") || lower.endsWith(".txt")) {
    let records: string[][];
    try {
      records = parse(Buffer.from(bytes).toString("utf8"), { skip_empty_lines: true, trim: true, bom: true, relax_column_count: true });
    } catch {
      return { ok: false, error: "The file could not be read as a CSV list." };
    }
    if (records.length === 0) return { ok: false, error: "The file is empty." };
    [headers, ...rows] = records;
  } else {
    return { ok: false, error: "Use an Excel (.xlsx) or CSV file." };
  }
  if (rows.length + 1 > PHONE_LIST_MAX_ROWS) return { ok: false, error: `The list has more than ${PHONE_LIST_MAX_ROWS} rows.` };

  const column = extractPhones(headers, rows);
  if (!column.ok) return { ok: false, error: column.error };
  return { ok: true, filename, sha256, values: column.values };
}
