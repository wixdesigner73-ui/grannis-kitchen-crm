// Date reading for etaps reports (docs/PLAN.md section 5.3). The real files use MM/DD/YYYY HH:mm (month
// first, proven from the sample files). Nothing is guessed: a date that is not exactly in that format
// is reported, and the upload code (T8) rejects the whole file if there is even one. Dates are
// Karachi local time and are returned as instants. Pure: no database.

import { formatDateKey, instantFromKarachi, isValidDateKey } from "@/lib/time";

export type ParsedDate =
  | { kind: "empty" }
  | { kind: "ok"; date: Date }
  | { kind: "bad"; reason: "DD_MM" | "FORMAT" | "INVALID_DATE" | "NOT_TEXT"; text: string };

const PATTERN = /^(\d{1,2})\/(\d{1,2})\/(\d{4}) (\d{1,2}):(\d{2})$/;

// An empty cell, a blank or a single dash all mean "no date" (the real files put "-" in empty date cells).
export function isEmptyCell(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === "string") {
    const t = value.trim();
    return t === "" || t === "-";
  }
  return false;
}

export function parseEtapsDate(value: unknown): ParsedDate {
  if (isEmptyCell(value)) return { kind: "empty" };

  // A real Excel date cell: Excel stores no time zone, and exceljs hands the wall-clock time back as UTC fields.
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return { kind: "bad", reason: "INVALID_DATE", text: "(invalid date)" };
    const key = formatDateKey(value.getUTCFullYear(), value.getUTCMonth() + 1, value.getUTCDate());
    return { kind: "ok", date: instantFromKarachi(key, value.getUTCHours() * 60 + value.getUTCMinutes()) };
  }

  if (typeof value !== "string") return { kind: "bad", reason: "NOT_TEXT", text: String(value) };

  const text = value.trim();
  const m = PATTERN.exec(text);
  if (!m) return { kind: "bad", reason: "FORMAT", text };

  const first = Number(m[1]);
  const second = Number(m[2]);
  const year = Number(m[3]);
  const hour = Number(m[4]);
  const minute = Number(m[5]);

  // A first number above 12 cannot be a month: the file is written day-first.
  if (first > 12) return { kind: "bad", reason: "DD_MM", text };
  if (hour > 23 || minute > 59) return { kind: "bad", reason: "INVALID_DATE", text };

  const key = formatDateKey(year, first, second);
  if (!isValidDateKey(key)) return { kind: "bad", reason: "INVALID_DATE", text };
  return { kind: "ok", date: instantFromKarachi(key, hour * 60 + minute) };
}

export const BAD_DATE_MESSAGES: Record<Extract<ParsedDate, { kind: "bad" }>["reason"], string> = {
  DD_MM: "looks day-first (DD/MM/YYYY), but etaps files must be MM/DD/YYYY HH:mm",
  FORMAT: "is not in the format MM/DD/YYYY HH:mm",
  INVALID_DATE: "is not a real date or time",
  NOT_TEXT: "is not a date",
};
