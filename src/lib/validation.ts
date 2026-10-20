import * as z from "zod";

export const loginSchema = z.object({
  email: z.email({ error: "Enter a valid email address." }),
  password: z.string().min(1, { error: "Password is required." }),
});

// ---- form-field validation shared by every server action (docs/PLAN.md, T3) ------
// Form input is untrusted: numbers can be NaN, negative, fractional or huge, text can
// be any length, and ids can be anything. Each helper returns either a clean value
// or a plain-language error, and never throws.

export type FieldResult<T> = { ok: true; value: T } | { ok: false; error: string };

const ok = <T>(value: T): FieldResult<T> => ({ ok: true, value });
const fail = (error: string): FieldResult<never> => ({ ok: false, error });

// The first error among several field results, or null if all are fine.
export function firstFailure(...results: FieldResult<unknown>[]): string | null {
  for (const result of results) if (!result.ok) return result.error;
  return null;
}

const isBlank = (raw: unknown) => raw === null || raw === undefined || (typeof raw === "string" && raw.trim() === "");

export function textField(
  raw: unknown,
  label: string,
  options: { max: number; required?: boolean }
): FieldResult<string | null> {
  if (isBlank(raw)) return options.required ? fail(`${label} is required.`) : ok(null);
  if (typeof raw !== "string") return fail(`${label} is not valid.`);
  const value = raw.trim();
  if (value.length > options.max) return fail(`${label} must be at most ${options.max} characters.`);
  return ok(value);
}

// A whole number inside [min, max]. "12" and " 12 " are fine; "", "1.5", "1e3", "NaN", "abc" are not.
export function wholeNumberField(
  raw: unknown,
  label: string,
  min: number,
  max: number,
  options: { required?: boolean } = {}
): FieldResult<number | null> {
  if (isBlank(raw)) return options.required ? fail(`${label} is required.`) : ok(null);
  const text = typeof raw === "number" ? String(raw) : typeof raw === "string" ? raw.trim() : "";
  if (!/^-?\d{1,15}$/.test(text)) return fail(`${label} must be a whole number.`);
  const value = Number(text);
  if (!Number.isSafeInteger(value) || value < min || value > max) return fail(`${label} must be between ${min} and ${max}.`);
  return ok(value === 0 ? 0 : value); // never -0
}

// A money-like number with at most 2 decimals inside [min, max].
export function decimalField(
  raw: unknown,
  label: string,
  min: number,
  max: number,
  options: { required?: boolean } = {}
): FieldResult<number | null> {
  if (isBlank(raw)) return options.required ? fail(`${label} is required.`) : ok(null);
  const text = typeof raw === "number" ? String(raw) : typeof raw === "string" ? raw.trim() : "";
  if (!/^-?\d{1,12}(\.\d{1,2})?$/.test(text)) return fail(`${label} must be a number with at most 2 decimals.`);
  const value = Number(text);
  if (!Number.isFinite(value) || value < min || value > max) return fail(`${label} must be between ${min} and ${max}.`);
  return ok(value === 0 ? 0 : value);
}

// Record ids are cuid or uuid style: letters, digits, "-" and "_", at most 64 characters.
const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export function isValidId(value: unknown): value is string {
  return typeof value === "string" && ID_PATTERN.test(value);
}

export function idField(raw: unknown, label: string): FieldResult<string> {
  return isValidId(raw) ? ok(raw) : fail(`${label} is missing or not valid.`);
}

export function idListField(raw: unknown[], label: string, maxItems: number): FieldResult<string[]> {
  if (raw.length === 0) return fail(`Select at least one ${label}.`);
  if (raw.length > maxItems) return fail(`Too many selections (at most ${maxItems}).`);
  if (!raw.every(isValidId)) return fail(`A selected ${label} is not valid.`);
  return ok([...new Set(raw as string[])]);
}

// Upper-case key such as an outcome or status key (ORDERED, NO_ANSWER).
export function keyField(raw: unknown, label: string): FieldResult<string> {
  return typeof raw === "string" && /^[A-Z][A-Z0-9_]{1,49}$/.test(raw) ? ok(raw) : fail(`${label} is missing or not valid.`);
}

export function emailField(raw: unknown, label: string, options: { required?: boolean } = {}): FieldResult<string | null> {
  if (isBlank(raw)) return options.required ? fail(`${label} is required.`) : ok(null);
  if (typeof raw !== "string") return fail(`${label} is not valid.`);
  const value = raw.trim().toLowerCase();
  if (value.length > 254 || !z.email().safeParse(value).success) return fail(`${label} must be a valid email address.`);
  return ok(value);
}

// ---- call outcome order rows --------------------------------------------------------
// The call form sends parallel lists (productId[], quantity[], newProductName[], newProductPrice[]).
export type OrderRowInput = { productId: string; quantity: number; newProductName: string | null; newProductPrice: number | null };

export const MAX_ORDER_ROWS = 50;

export function parseOrderRows(
  productIds: unknown[],
  quantities: unknown[],
  newNames: unknown[],
  newPrices: unknown[],
  newProductSentinel: string
): FieldResult<OrderRowInput[]> {
  if (productIds.length > MAX_ORDER_ROWS) return fail(`An order can have at most ${MAX_ORDER_ROWS} items.`);
  const rows: OrderRowInput[] = [];
  for (let i = 0; i < productIds.length; i++) {
    const id = productIds[i];
    const isNew = id === newProductSentinel;
    if (!isNew && (typeof id !== "string" || id === "")) continue; // an empty row is ignored, as before
    if (!isNew && !isValidId(id)) return fail(`Item ${i + 1}: the product is not valid.`);

    const quantity = wholeNumberField(quantities[i], `Item ${i + 1} quantity`, 1, 1000);
    if (!quantity.ok) return quantity;

    let newProductName: string | null = null;
    let newProductPrice: number | null = null;
    if (isNew) {
      const name = textField(newNames[i], `Item ${i + 1} new product name`, { max: 200 });
      if (!name.ok) return name;
      if (name.value === null) continue; // a new-product row without a name is ignored, as before
      const price = decimalField(newPrices[i], `Item ${i + 1} new product price`, 0, 10_000_000);
      if (!price.ok) return price;
      newProductName = name.value;
      newProductPrice = price.value ?? 0;
    }
    rows.push({ productId: String(id), quantity: quantity.value ?? 1, newProductName, newProductPrice });
  }
  return ok(rows);
}

// A follow-up date/time the agent typed: must be a real moment, not long past, not
// more than a year ahead. Returns null when blank. (Time-zone handling is T1b.)
export function futureDateTimeField(raw: unknown, label: string, now: Date = new Date()): FieldResult<Date | null> {
  if (isBlank(raw)) return ok(null);
  if (typeof raw !== "string") return fail(`${label} is not valid.`);
  const value = new Date(raw);
  if (Number.isNaN(value.getTime())) return fail(`${label} is not a valid date and time.`);
  const earliest = now.getTime() - 24 * 3_600_000;
  const latest = now.getTime() + 366 * 24 * 3_600_000;
  if (value.getTime() < earliest || value.getTime() > latest) return fail(`${label} must be within the next year.`);
  return ok(value);
}
