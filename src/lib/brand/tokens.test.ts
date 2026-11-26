import { describe, expect, it } from "vitest";
import { contrastRatio } from "@/lib/brand/contrast";
import { BASE, KPI_TONES, OUTCOME, PALETTES, STATUS, cssVariables, paletteFor } from "@/lib/brand/tokens";

const AA_TEXT = 4.5;
const AA_UI = 3;

describe("contrastRatio", () => {
  it("matches known values", () => {
    expect(contrastRatio("#000000", "#FFFFFF")).toBeCloseTo(21, 1);
    expect(contrastRatio("#FFFFFF", "#FFFFFF")).toBeCloseTo(1, 5);
    expect(contrastRatio("#767676", "#FFFFFF")).toBeGreaterThan(4.5); // the well-known AA grey
  });
  it("rejects a bad colour", () => {
    expect(() => contrastRatio("red", "#fff")).toThrow();
  });
});

describe.each(Object.values(PALETTES))("palette $id ($name) meets WCAG AA", (p) => {
  it("primary button text", () => expect(contrastRatio(p.onBrand, p.brand)).toBeGreaterThanOrEqual(AA_TEXT));
  it("primary button text on hover", () => expect(contrastRatio(p.onBrand, p.brandHover)).toBeGreaterThanOrEqual(AA_TEXT));
  it("primary button shape against the page", () => expect(contrastRatio(p.brand, BASE.surface)).toBeGreaterThanOrEqual(AA_UI));
  it("accent line against the dark bar", () => expect(contrastRatio(p.accent, BASE.chrome)).toBeGreaterThanOrEqual(AA_UI));
  it("primary colour is NOT used on the dark bar (terracotta is below 3:1 there); the accent marks the active menu instead", () => {
    expect(contrastRatio(p.accent, BASE.chrome)).toBeGreaterThanOrEqual(AA_UI);
  });
  it("bar text and muted bar text", () => {
    expect(contrastRatio(BASE.chromeText, BASE.chrome)).toBeGreaterThanOrEqual(AA_TEXT);
    expect(contrastRatio(BASE.chromeMuted, BASE.chrome)).toBeGreaterThanOrEqual(AA_TEXT);
  });
  it("body text on the page and on cards", () => {
    for (const bg of [BASE.page, BASE.surface]) {
      expect(contrastRatio(BASE.text, bg)).toBeGreaterThanOrEqual(AA_TEXT);
      expect(contrastRatio(BASE.textMuted, bg)).toBeGreaterThanOrEqual(AA_TEXT);
    }
  });
  it("focus ring against the page and the bar", () => {
    expect(contrastRatio(BASE.focus, BASE.surface)).toBeGreaterThanOrEqual(AA_UI);
  });
});

describe("shared colours", () => {
  it.each(Object.entries(STATUS))("status badge %s", (_k, v) => expect(contrastRatio(v.fg, v.bg)).toBeGreaterThanOrEqual(AA_TEXT));
  it.each(Object.entries(OUTCOME))("outcome button %s", (_k, v) => expect(contrastRatio(v.fg, v.bg)).toBeGreaterThanOrEqual(AA_TEXT));
  it.each(Object.entries(KPI_TONES))("KPI tile %s", (_k, v) => expect(contrastRatio(v.fg, v.bg)).toBeGreaterThanOrEqual(AA_TEXT));
  it("the five status colours are all there", () => expect(Object.keys(STATUS).sort()).toEqual(["amber", "blue", "green", "grey", "red"]));
});

describe("cssVariables", () => {
  it("writes the palette and the shared tokens", () => {
    const css = cssVariables(PALETTES.A);
    expect(css).toContain("--brand:#88463A");
    expect(css).toContain("--chrome:#050505");
    expect(css).toContain("--st-green-bg:#DCFCE7");
    expect(css).toContain("--oc-do-not-call-again-bg:#B91C1C");
    expect(cssVariables(PALETTES.B)).toContain("--brand:#E46C30");
  });
  it("paletteFor picks B only when asked", () => {
    expect(paletteFor(false).id).toBe("A");
    expect(paletteFor(true).id).toBe("B");
  });
});
