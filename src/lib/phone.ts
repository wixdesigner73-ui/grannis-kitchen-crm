// Phone-number rule (docs/PLAN.md section 4, requirements section 2 and 4).
//
// A customer is identified by their mobile number in E.164 form (+923XXXXXXXXX).
// The local form 0XXX-XXXXXXX is kept for display and copying only.
// Numbers are never guessed: anything that cannot be read with certainty is
// INVALID with a reason, so the manager can fix it.

export type PhoneIssue =
  | "EMPTY"
  | "NON_NUMERIC"
  | "SCIENTIFIC_NOTATION"
  | "MULTIPLE_NUMBERS"
  | "TOO_SHORT"
  | "TOO_LONG"
  | "NOT_MOBILE"
  | "FOREIGN_NUMBER"
  | "REPEATED_DIGITS"
  | "EXTRA_ZERO_AFTER_COUNTRY_CODE";

// Set when a number was accepted only after a known, safe repair. The manager
// can see these (requirement Q5: "accept and flag").
export type PhoneRepair = "LEADING_ZERO";

export type PhoneResult =
  | { status: "VALID"; e164: string; local: string; repaired: PhoneRepair | null }
  | { status: "INVALID"; issue: PhoneIssue };

export const PHONE_ISSUE_LABELS: Record<PhoneIssue, string> = {
  EMPTY: "No phone number",
  NON_NUMERIC: "Contains letters or symbols",
  SCIENTIFIC_NOTATION: "Spreadsheet damaged the number (scientific notation)",
  MULTIPLE_NUMBERS: "More than one number in the cell",
  TOO_SHORT: "Too short",
  TOO_LONG: "Too long",
  NOT_MOBILE: "Not a Pakistani mobile number (landline or other)",
  FOREIGN_NUMBER: "Not a Pakistani number",
  REPEATED_DIGITS: "All the same digit",
  EXTRA_ZERO_AFTER_COUNTRY_CODE: "Extra 0 after +92",
};

// Arabic-Indic (U+0660-0669) and Eastern Arabic-Indic / Persian (U+06F0-06F9) digits
// map to ASCII exactly, so converting them is not a guess.
function toAsciiDigits(text: string): string {
  return text
    .normalize("NFKC")
    .replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (c) => String(c.charCodeAt(0) - 0x06f0));
}

const invalid = (issue: PhoneIssue): PhoneResult => ({ status: "INVALID", issue });

export function normalizePhone(raw: unknown): PhoneResult {
  if (raw === null || raw === undefined) return invalid("EMPTY");
  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) return invalid("NON_NUMERIC");
    raw = String(raw);
  }
  if (typeof raw !== "string") return invalid("NON_NUMERIC");

  let text = toAsciiDigits(raw).trim();
  if (text === "") return invalid("EMPTY");

  if (/^\+?\d+(\.\d+)?e[+-]?\d+$/i.test(text.replace(/\s+/g, ""))) return invalid("SCIENTIFIC_NOTATION");

  // Two or more number-sized pieces separated by , ; / | & "or" "and" or line breaks.
  const pieces = text
    .split(/[,;/\\|&\n\r]+|\s+(?:or|and)\s+/i)
    .filter((piece) => piece.replace(/\D/g, "").length >= 7);
  if (pieces.length > 1) return invalid("MULTIPLE_NUMBERS");

  // A number a spreadsheet turned into a decimal, e.g. 3011234567.0
  const withoutSpaces = text.replace(/\s+/g, "");
  if (/^\d+\.0+$/.test(withoutSpaces)) text = withoutSpaces.replace(/\.0+$/, "");

  if (!/^\+?[\d\s\-().]+$/.test(text)) return invalid("NON_NUMERIC");

  const digits = text.replace(/\D/g, "");
  if (digits === "") return invalid("EMPTY");
  const hasPlus = text.startsWith("+");

  let national: string; // digits after the country code or the leading 0
  let viaCountryCode = false;
  let repaired: PhoneRepair | null = null;

  if (hasPlus) {
    if (!digits.startsWith("92")) return invalid("FOREIGN_NUMBER");
    national = digits.slice(2);
    viaCountryCode = true;
  } else if (digits.startsWith("0092")) {
    national = digits.slice(4);
    viaCountryCode = true;
  } else if (digits.startsWith("92") && digits.length >= 11) {
    national = digits.slice(2);
    viaCountryCode = true;
  } else if (digits.startsWith("0")) {
    national = digits.slice(1);
  } else {
    national = digits;
    if (national.length === 10 && national.startsWith("3")) repaired = "LEADING_ZERO";
  }

  if (viaCountryCode && national.startsWith("0")) return invalid("EXTRA_ZERO_AFTER_COUNTRY_CODE");
  if (national.length < 10) return invalid("TOO_SHORT");
  if (national.length > 10) return invalid("TOO_LONG");
  if (!national.startsWith("3")) return invalid("NOT_MOBILE");
  if (/^(\d)\1{9}$/.test(national)) return invalid("REPEATED_DIGITS");

  return {
    status: "VALID",
    e164: `+92${national}`,
    local: `0${national.slice(0, 3)}-${national.slice(3)}`,
    repaired,
  };
}

export function isValidPhone(result: PhoneResult): result is Extract<PhoneResult, { status: "VALID" }> {
  return result.status === "VALID";
}

export function localFromE164(e164: string): string | null {
  const match = /^\+923(\d{9})$/.exec(e164);
  if (!match) return null;
  const national = `3${match[1]}`;
  return `0${national.slice(0, 3)}-${national.slice(3)}`;
}

// What to do when a form submits a phone for an existing customer. If the text
// is exactly what is already stored, the phone is left alone, even if the stored
// number would not pass today's rule (for example an old landline), so that
// editing only the address never fails because of the phone.
export function resolvePhoneChange(
  currentPhone: string,
  submitted: string
): { kind: "UNCHANGED" } | { kind: "CHANGED"; result: PhoneResult } {
  if (submitted.trim() === currentPhone.trim()) return { kind: "UNCHANGED" };
  return { kind: "CHANGED", result: normalizePhone(submitted) };
}
