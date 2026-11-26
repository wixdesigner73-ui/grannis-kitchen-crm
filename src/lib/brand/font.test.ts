import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// The new look's font is Manrope through next/font: self-hosted, no request to an outside font service at runtime.
const SRC = path.join(process.cwd(), "src");
const read = (f: string) => readFileSync(path.join(SRC, f), "utf8");

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((e) => {
    const full = path.join(dir, e);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

describe("new look font", () => {
  const layout = read("app/layout.tsx");
  it("is Manrope from next/font/google, with preload off and applied only while the new look is on", () => {
    expect(layout).toContain('Manrope } from "next/font/google"');
    expect(layout).toMatch(/Manrope\(\{[\s\S]*preload: false/);
    expect(layout).toContain("lookState.on ? manrope.variable");
  });
  it("is used by the new look only", () => {
    const css = read("app/brand.css");
    expect(css).toMatch(/\[data-look="new"\] body \{\s*font-family: var\(--font-manrope\)/);
    expect(read("app/globals.css")).not.toContain("manrope");
  });
  it("no source file points at an outside font service (the browser must not call out for fonts)", () => {
    const offenders = walk(SRC)
      .filter((f) => /\.(tsx?|css)$/.test(f) && !f.includes(`${path.sep}generated${path.sep}`) && !f.endsWith(".test.ts"))
      .filter((f) => /fonts\.(googleapis|gstatic)\.com|use\.typekit|fonts\.bunny/.test(readFileSync(f, "utf8")));
    expect(offenders).toEqual([]);
  });
});
