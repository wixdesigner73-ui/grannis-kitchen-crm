// The column layout of the daily WhatsApp file (requirements 9). The real etaps bulk-sender format is not known yet, so the
// columns are configurable: which columns, in which order, with which header, filled from which customer field. Only this
// layout changes once the real format is known. The layout used is saved inside each batch, so an old file can be rebuilt.
// Pure.

export const COLUMN_SOURCES = ["PHONE_E164", "PHONE_E164_NO_PLUS", "PHONE_LOCAL", "FIRST_NAME", "FULL_NAME", "CUSTOMER_ID", "LAST_PRODUCT", "DUE_ON", "FIXED"] as const;
export type ColumnSource = (typeof COLUMN_SOURCES)[number];

export const SOURCE_LABELS: Record<ColumnSource, string> = {
  PHONE_E164: "Phone as +923001234567",
  PHONE_E164_NO_PLUS: "Phone as 923001234567",
  PHONE_LOCAL: "Phone as 0300-1234567",
  FIRST_NAME: "First name",
  FULL_NAME: "Full name",
  CUSTOMER_ID: "Customer ID (for tracking)",
  LAST_PRODUCT: "Last product bought",
  DUE_ON: "Reorder due date",
  FIXED: "Fixed text (for example the template name)",
};

export const PHONE_SOURCES: ReadonlySet<ColumnSource> = new Set(["PHONE_E164", "PHONE_E164_NO_PLUS", "PHONE_LOCAL"]);

export type LayoutColumn = { header: string; source: ColumnSource; fixedText?: string };
export type WhatsappLayout = { format: "CSV" | "XLSX"; columns: LayoutColumn[] };

export const DEFAULT_LAYOUT: WhatsappLayout = {
  format: "CSV",
  columns: [
    { header: "Phone", source: "PHONE_E164" },
    { header: "Name", source: "FIRST_NAME" },
    { header: "Customer ID", source: "CUSTOMER_ID" },
    { header: "Template", source: "FIXED", fixedText: "reorder_reminder" },
  ],
};

// What a file row is made from (saved with each batch item).
export type MessageFields = {
  phoneE164: string;
  phoneLocal: string;
  firstName: string;
  fullName: string;
  customerId: string;
  lastProduct: string | null;
  dueOn: string | null;
};

export type LayoutResult = { ok: true; value: WhatsappLayout } | { ok: false; error: string };

export function validateLayout(raw: unknown): LayoutResult {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "The layout is not valid." };
  const { format, columns } = raw as { format?: unknown; columns?: unknown };
  if (format !== "CSV" && format !== "XLSX") return { ok: false, error: "Choose CSV or XLSX as the file type." };
  if (!Array.isArray(columns) || columns.length === 0) return { ok: false, error: "The file needs at least one column." };
  if (columns.length > 20) return { ok: false, error: "A file can have at most 20 columns." };

  const out: LayoutColumn[] = [];
  const seen = new Set<string>();
  for (const [i, c] of columns.entries()) {
    if (!c || typeof c !== "object") return { ok: false, error: `Column ${i + 1} is not valid.` };
    const { header, source, fixedText } = c as { header?: unknown; source?: unknown; fixedText?: unknown };
    const name = typeof header === "string" ? header.trim() : "";
    if (name === "" || name.length > 60) return { ok: false, error: `Column ${i + 1} needs a header of 1 to 60 characters.` };
    if (seen.has(name.toLowerCase())) return { ok: false, error: `Two columns are called “${name}”.` };
    seen.add(name.toLowerCase());
    if (typeof source !== "string" || !(COLUMN_SOURCES as readonly string[]).includes(source)) return { ok: false, error: `Column “${name}” has an unknown source.` };
    if (source === "FIXED") {
      const text = typeof fixedText === "string" ? fixedText.trim() : "";
      if (text === "" || text.length > 200) return { ok: false, error: `Column “${name}” needs fixed text of 1 to 200 characters.` };
      out.push({ header: name, source: "FIXED", fixedText: text });
    } else {
      out.push({ header: name, source: source as ColumnSource });
    }
  }
  if (!out.some((c) => PHONE_SOURCES.has(c.source))) return { ok: false, error: "The file needs a phone column." };
  return { ok: true, value: { format, columns: out } };
}

export function valueFor(column: LayoutColumn, f: MessageFields): string {
  switch (column.source) {
    case "PHONE_E164":
      return f.phoneE164;
    case "PHONE_E164_NO_PLUS":
      return f.phoneE164.replace(/^\+/, "");
    case "PHONE_LOCAL":
      return f.phoneLocal;
    case "FIRST_NAME":
      return f.firstName;
    case "FULL_NAME":
      return f.fullName;
    case "CUSTOMER_ID":
      return f.customerId;
    case "LAST_PRODUCT":
      return f.lastProduct ?? "";
    case "DUE_ON":
      return f.dueOn ?? "";
    case "FIXED":
      return column.fixedText ?? "";
  }
}

export const renderRow = (layout: WhatsappLayout, f: MessageFields): string[] => layout.columns.map((c) => valueFor(c, f));

export const firstNameOf = (fullName: string): string => fullName.trim().split(/\s+/)[0] ?? fullName;
