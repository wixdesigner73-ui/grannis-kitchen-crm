import { parse } from "csv-parse/sync";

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

// Canonicalizes to the same "0XXX-XXXXXXX" format used everywhere else in
// the app (seed data, spec's own examples) so a CSV match against an
// existing customer's phone actually hits, regardless of how the source
// file formatted it (spaces, dashes, +92 country code, etc).
export function normalizePhone(raw: string): string | null {
  let digits = raw.replace(/\D/g, "");
  if (digits.startsWith("92") && digits.length === 12) digits = "0" + digits.slice(2);

  if (digits.length !== 11 || !digits.startsWith("0")) return null;
  return `${digits.slice(0, 4)}-${digits.slice(4)}`;
}

export type CsvRow = { name: string; phone: string; email: string | null; address: string | null; city: string | null };
export type InvalidRow = { row: number; reason: string };

export function parseCustomerCsv(text: string): { valid: CsvRow[]; invalid: InvalidRow[]; duplicatesInFile: number } {
  const records: Record<string, string>[] = parse(text, {
    columns: true,
    skip_empty_lines: true,
    trim: true,
    bom: true,
  });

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
    const phone = normalizePhone(phoneRaw);
    if (!phone) {
      invalid.push({ row: rowNum, reason: `Invalid phone number: "${phoneRaw}"` });
      return;
    }
    if (seenPhones.has(phone)) {
      duplicatesInFile += 1;
      return;
    }
    seenPhones.add(phone);

    valid.push({
      name,
      phone,
      email: fieldMap.email ? record[fieldMap.email]?.trim() || null : null,
      address: fieldMap.address ? record[fieldMap.address]?.trim() || null : null,
      city: fieldMap.city ? record[fieldMap.city]?.trim() || null : null,
    });
  });

  return { valid, invalid, duplicatesInFile };
}
