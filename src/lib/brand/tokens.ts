// T-BRAND: the "new look" design tokens. One source of truth: the CSS variables are written from these values (cssVariables),
// and the contrast test (tokens.test.ts) checks every text/background pair below against WCAG AA.
//
// Colours were read from the client's logo and website and from the agency's website (25 Nov 2026):
//   Zcorebit site: page #050505, text #FFF8F0, logo orange #E46C30, logo gold #FCC00C.
//   Grannis Kitchen: logo terracotta #84483C, site button #88463A, logo gold #F0D890.
// Variant A = Grannis Kitchen terracotta as primary, variant B = Zcorebit orange as primary. Status colours are the same in both.

export type BrandPalette = {
  id: "A" | "B";
  name: string;
  brand: string; // primary buttons and the active-menu marker
  brandHover: string;
  onBrand: string; // text on a primary button
  accent: string; // small highlights on the dark bar (a line, an icon), never body text
};

export const PALETTES: Record<"A" | "B", BrandPalette> = {
  A: { id: "A", name: "Grannis Kitchen terracotta", brand: "#88463A", brandHover: "#733a30", onBrand: "#FFFFFF", accent: "#F0D890" },
  B: { id: "B", name: "Zcorebit orange", brand: "#E46C30", brandHover: "#F07F46", onBrand: "#050505", accent: "#FCC00C" },
};

// Shared by both variants.
export const BASE = {
  chrome: "#050505", // the dark top bar (the agency's page colour)
  chromeText: "#FFF8F0", // text on the bar
  chromeMuted: "#C9C1B8", // secondary text on the bar
  chromeLine: "#2A2623",
  page: "#F6F3EE", // content area: warm off-white
  surface: "#FFFFFF",
  border: "#E4DED5",
  text: "#1C1917",
  textMuted: "#57534E",
  focus: "#2563EB",
} as const;

// Status badges: soft background, dark text of the same hue.
export const STATUS = {
  green: { bg: "#DCFCE7", fg: "#166534", label: "ordered, delivered" },
  amber: { bg: "#FEF3C7", fg: "#92400E", label: "pending, callback" },
  blue: { bg: "#DBEAFE", fg: "#1E40AF", label: "shipped" },
  red: { bg: "#FEE2E2", fg: "#991B1B", label: "blocked, Stop list, returned" },
  grey: { bg: "#F1F5F9", fg: "#334155", label: "neutral" },
} as const;

// The large outcome buttons in the call popup (solid fill, text chosen for contrast).
export const OUTCOME = {
  ORDERED: { bg: "#15803D", fg: "#FFFFFF" },
  FOLLOW_UP: { bg: "#F59E0B", fg: "#1C1917" },
  NO_ANSWER: { bg: "#475569", fg: "#FFFFFF" },
  DO_NOT_CALL_AGAIN: { bg: "#B91C1C", fg: "#FFFFFF" },
} as const;

// KPI card accents (icon tile colours); each pair is a tinted tile with a dark icon.
export const KPI_TONES = {
  gold: { bg: "#FEF3C7", fg: "#92400E" },
  green: { bg: "#DCFCE7", fg: "#166534" },
  blue: { bg: "#DBEAFE", fg: "#1E40AF" },
  red: { bg: "#FEE2E2", fg: "#991B1B" },
  plum: { bg: "#F3E8FF", fg: "#6B21A8" },
  slate: { bg: "#F1F5F9", fg: "#334155" },
} as const;

export function paletteFor(variantB: boolean): BrandPalette {
  return variantB ? PALETTES.B : PALETTES.A;
}

// The CSS custom properties for one palette, as a style string for <html style="...">.
export function cssVariables(p: BrandPalette): string {
  const vars: Record<string, string> = {
    "--brand": p.brand,
    "--brand-hover": p.brandHover,
    "--on-brand": p.onBrand,
    "--accent": p.accent,
    "--chrome": BASE.chrome,
    "--chrome-text": BASE.chromeText,
    "--chrome-muted": BASE.chromeMuted,
    "--chrome-line": BASE.chromeLine,
    "--page": BASE.page,
    "--surface": BASE.surface,
    "--line": BASE.border,
    "--ink": BASE.text,
    "--ink-muted": BASE.textMuted,
    "--focus": BASE.focus,
    "--radius": "0.75rem",
    "--shadow": "0 1px 2px rgba(5,5,5,0.06), 0 4px 12px rgba(5,5,5,0.06)",
  };
  for (const [k, v] of Object.entries(STATUS)) {
    vars[`--st-${k}-bg`] = v.bg;
    vars[`--st-${k}-fg`] = v.fg;
  }
  for (const [k, v] of Object.entries(OUTCOME)) {
    vars[`--oc-${k.toLowerCase().replace(/_/g, "-")}-bg`] = v.bg;
    vars[`--oc-${k.toLowerCase().replace(/_/g, "-")}-fg`] = v.fg;
  }
  for (const [k, v] of Object.entries(KPI_TONES)) {
    vars[`--kpi-${k}-bg`] = v.bg;
    vars[`--kpi-${k}-fg`] = v.fg;
  }
  return Object.entries(vars).map(([k, v]) => `${k}:${v}`).join(";");
}
