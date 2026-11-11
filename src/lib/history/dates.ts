// T-HISTORY: dates in the two history file families. Nothing is guessed: a value that is not text in exactly the
// expected format is refused (the whole file is refused if even one row is). Karachi local time. Pure.
//   orders:  YYYY-MM-DD HH:mm   (year first)
//   calls:   DD-MM-YYYY HH:mm   (day first)

import { formatDateKey, instantFromKarachi, isValidDateKey } from "@/lib/time";

export type HistoryDate = { ok: true; date: Date } | { ok: false; reason: "EMPTY" | "NOT_TEXT" | "FORMAT" | "INVALID_DATE"; text: string };

const ORDER = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/;
const CALL = /^(\d{2})-(\d{2})-(\d{4}) (\d{2}):(\d{2})$/;

function build(pattern: RegExp, order: [number, number, number], value: unknown): HistoryDate {
  if (value === null || value === undefined) return { ok: false, reason: "EMPTY", text: "" };
  if (typeof value !== "string") return { ok: false, reason: "NOT_TEXT", text: String(value) };
  const text = value.trim();
  if (text === "") return { ok: false, reason: "EMPTY", text };
  const m = pattern.exec(text);
  if (!m) return { ok: false, reason: "FORMAT", text };
  const year = Number(m[order[0]]);
  const month = Number(m[order[1]]);
  const day = Number(m[order[2]]);
  const hour = Number(m[4]);
  const minute = Number(m[5]);
  const key = formatDateKey(year, month, day);
  if (!isValidDateKey(key) || hour > 23 || minute > 59) return { ok: false, reason: "INVALID_DATE", text };
  return { ok: true, date: instantFromKarachi(key, hour * 60 + minute) };
}

export const parseHistoryOrderDate = (value: unknown): HistoryDate => build(ORDER, [1, 2, 3], value);
export const parseHistoryCallDate = (value: unknown): HistoryDate => build(CALL, [3, 2, 1], value);

// "2026-03" for the month chunk an instant belongs to (Karachi calendar month).
export function monthKeyOf(instant: Date): string {
  const k = new Date(instant.getTime() + 5 * 3_600_000).toISOString();
  return k.slice(0, 7);
}
