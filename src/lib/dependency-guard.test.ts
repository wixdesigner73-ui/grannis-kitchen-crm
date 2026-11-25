import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Next.js 16.0.0 to 16.4.4 carry published security advisories (fixed in 16.4.5). This fails if someone pins an older version again.
const MIN_NEXT = [16, 4, 5];

function parse(v: string): number[] {
  return v.replace(/^[^\d]*/, "").split(".").map((n) => parseInt(n, 10));
}
function atLeast(v: number[], min: number[]): boolean {
  for (let i = 0; i < 3; i++) {
    if ((v[i] ?? 0) !== min[i]) return (v[i] ?? 0) > min[i];
  }
  return true;
}

describe("dependency guard", () => {
  const pkg = JSON.parse(readFileSync(join(process.cwd(), "package.json"), "utf8"));

  it("atLeast compares versions part by part", () => {
    expect(atLeast([16, 4, 4], MIN_NEXT)).toBe(false);
    expect(atLeast([16, 4, 5], MIN_NEXT)).toBe(true);
    expect(atLeast([16, 10, 0], MIN_NEXT)).toBe(true);
    expect(atLeast([15, 9, 9], MIN_NEXT)).toBe(false);
  });

  it("next is pinned to a patched version", () => {
    expect(atLeast(parse(pkg.dependencies.next), MIN_NEXT)).toBe(true);
  });

  it("eslint-config-next matches next", () => {
    expect(pkg.devDependencies["eslint-config-next"]).toBe(pkg.dependencies.next);
  });
});
