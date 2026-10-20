import { parse } from "csv-parse/sync";
import { PHONE_ISSUE_LABELS, isValidPhone, normalizePhone as parsePhone } from "@/lib/phone";

// Only these fields are mapped from a CSV — anything else in the file is
// read but discarded, per spec §11B ("map only relevant fields", "do not
// clutter the agent interface with irrelevant source fields").
const FIELD_ALIASES: Record<string, string[]> = {
  name: ["name", "customername", "fullname"],
  phone: ["phone", "phonenumber", "mobile", "contact"],
  email: ["email", "emailaddress"],
  address: ["address", "streetaddress"],
  city: ["city"],
};

function normalizeHeader(header: string): string {
  return header.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function buildFieldMap(headers: string[]): Record<string, string> {
  const map: Record<string, string> = {};
  const normalized = headers.map((h) => ({ original: h, normalized: normalizeHeader(h) }));

  for (const [field, aliases] of Object.entries(FIELD_ALIASES)) {
    const match = normalized.find((h) => aliases.includes(h.normalized));
    if (match) map[field] = match.original;
  }
  return map;
}

// Returns the local "0XXX-XXXXXXX" form of a valid Pakistani MOBILE number, or
// null. Kept with its old signature for the scripts that still import it; the
// rule itself now lives in src/lib/phone.ts (E.164 identity, never guessed).
export function normalizePhone(raw: string): string | null {
  const result = parsePhone(raw);
  return isValidPhone(result) ? result.local : null;
}

export type CsvRow = {
  name: string;
  phone: string; // local form 0XXX-XXXXXXX
  phoneE164: string; // identity, +923XXXXXXXXX
  phoneRepaired: boolean; // accepted after a known repair (Excel dropped the leading 0)
  email: string | null;
  address: string | null;
  city: string | null;
};
export type InvalidRow = { row: number; reason: string };

// Limits for one customer CSV upload (T3). The server-action body limit in
// next.config.ts is set a little above CSV_MAX_FILE_BYTES so a file of exactly
// this size is not refused before it reaches the check.
export const CSV_MAX_FILE_BYTES = 5 * 1024 * 1024;
export const CSV_MAX_ROWS = 20_000;

export type ParsedCustomerCsv = {
  valid: CsvRow[];
  invalid: InvalidRow[];
  duplicatesInFile: number;
  // Set (and nothing else filled in) when the file has more rows than allowed.
  tooManyRows?: boolean;
};

export function parseCustomerCsv(text: string, options: { maxRows?: number } = {}): ParsedCustomerCsv {
  const records: Record<string, string>[] = parse(text, {
    columns: true,
    skip_empty_lines: true,
    trim: true,
    bom: true,
  });

  if (options.maxRows !== undefined && records.length > options.maxRows) {
    return { valid: [], invalid: [], duplicatesInFile: 0, tooManyRows: true };
  }
  if (records.length === 0) {
    return { valid: [], invalid: [], duplicatesInFile: 0 };
  }

  const fieldMap = buildFieldMap(Object.keys(records[0]));
  const valid: CsvRow[] = [];
  const invalid: InvalidRow[] = [];
  const seenPhones = new Set<string>();
  let duplicatesInFile = 0;

  records.forEach((record, index) => {
    const rowNum = index + 2; // +1 for 0-index, +1 for header row
    const name = fieldMap.name ? record[fieldMap.name]?.trim() : "";
    const phoneRaw = fieldMap.phone ? record[fieldMap.phone]?.trim() : "";

    if (!name) {
      invalid.push({ row: rowNum, reason: "Missing name" });
      return;
    }
    if (!phoneRaw) {
      invalid.push({ row: rowNum, reason: "Missing phone" });
      return;
    }
    const parsed = parsePhone(phoneRaw);
    if (!isValidPhone(parsed)) {
      invalid.push({ row: rowNum, reason: `Invalid phone number "${phoneRaw}": ${PHONE_ISSUE_LABELS[parsed.issue]}` });
      return;
    }
    if (seenPhones.has(parsed.e164)) {
      duplicatesInFile += 1;
      return;
    }
    seenPhones.add(parsed.e164);

    valid.push({
      name,
      phone: parsed.local,
      phoneE164: parsed.e164,
      phoneRepaired: parsed.repaired !== null,
      email: fieldMap.email ? record[fieldMap.email]?.trim() || null : null,
      address: fieldMap.address ? record[fieldMap.address]?.trim() || null : null,
      city: fieldMap.city ? record[fieldMap.city]?.trim() || null : null,
    });
  });

  return { valid, invalid, duplicatesInFile };
}
