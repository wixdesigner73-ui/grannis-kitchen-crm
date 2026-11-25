// T-ASSIGN: a pasted or uploaded list of phone numbers (any spelling) turned into clean numbers. Pure.
// One number per line is the normal case; a line may also hold several cells (comma, semicolon or tab, as in a CSV with a name
// beside the number): the first cell that is a usable mobile number is taken. Lines with no digits at all (a header, a blank
// line) are ignored. Repeats are counted once. A line with digits that is not a usable number is reported (first characters only,
// never the whole line, so a list is not echoed back).

import { normalizePhone } from "@/lib/phone";

export type ParsedPhone = { e164: string; local: string };
export type ParsedList = {
  phones: ParsedPhone[];
  unusable: { line: number; preview: string }[];
  duplicates: number;
  linesRead: number;
};

export const MAX_LIST_ENTRIES = 1000;

export function parsePhoneList(text: string): ParsedList {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const seen = new Set<string>();
  const out: ParsedList = { phones: [], unusable: [], duplicates: 0, linesRead: 0 };
  lines.forEach((raw, i) => {
    const line = raw.trim();
    if (line === "" || !/\d/.test(line)) return;
    out.linesRead++;
    const cells = line.split(/[,;\t]/).map((c) => c.trim()).filter((c) => /\d/.test(c));
    for (const cell of cells) {
      const p = normalizePhone(cell);
      if (p.status === "VALID") {
        if (seen.has(p.e164)) out.duplicates++;
        else { seen.add(p.e164); out.phones.push({ e164: p.e164, local: p.local }); }
        return;
      }
    }
    out.unusable.push({ line: i + 1, preview: line.slice(0, 6) + (line.length > 6 ? "…" : "") });
  });
  return out;
}
