// A fingerprint of everything the preview showed, so the confirm step can prove the plan has not changed
// between "check" and "save" (another upload, a mapping edit...). Keys are sorted and dates become ISO text,
// so the same plan always gives the same hash. Pure (node:crypto only).

import { createHash } from "node:crypto";

function canonical(value: unknown): unknown {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const item = (value as Record<string, unknown>)[key];
      if (item !== undefined) out[key] = canonical(item);
    }
    return out;
  }
  if (typeof value === "number" && !Number.isFinite(value)) return String(value);
  return value;
}

export function planFingerprint(parts: unknown): string {
  return createHash("sha256").update(JSON.stringify(canonical(parts))).digest("hex");
}

export function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}
