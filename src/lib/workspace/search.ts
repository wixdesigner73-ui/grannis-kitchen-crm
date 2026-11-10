// What the agent typed in the search box: a phone in any format, or part of a name. Pure.
import { normalizePhone } from "@/lib/phone";

export type SearchQuery =
  | { kind: "EMPTY" }
  | { kind: "PHONE"; e164: string; local: string } // a whole number: can also find customers who are not on the agent's list
  | { kind: "PARTIAL_PHONE"; tail: string } // part of a number: only the agent's own numbers
  | { kind: "NAME"; text: string };

// The part of a typed number that stays the same in every spelling (no leading 0, 92 or +92).
export function phoneTail(digits: string): string {
  let d = digits;
  if (d.startsWith("0092")) d = d.slice(4);
  else if (d.startsWith("92") && d.length > 9) d = d.slice(2);
  else if (d.startsWith("0")) d = d.slice(1);
  return d;
}

export function parseSearch(raw: string): SearchQuery {
  const text = raw.trim();
  if (text.length < 2) return { kind: "EMPTY" };
  const looksLikeNumber = /^[+\d\s\-().]+$/.test(text);
  const digits = text.replace(/\D/g, "");
  if (looksLikeNumber) {
    if (digits.length >= 10) {
      const phone = normalizePhone(text);
      if (phone.status === "VALID") return { kind: "PHONE", e164: phone.e164, local: phone.local };
    }
    const tail = phoneTail(digits);
    return tail.length >= 3 ? { kind: "PARTIAL_PHONE", tail } : { kind: "EMPTY" };
  }
  return { kind: "NAME", text };
}
