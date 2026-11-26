import { prisma } from "@/lib/prisma";
import { getSettings } from "@/lib/settings/store";
import { cssVariables, paletteFor } from "@/lib/brand/tokens";

export type Look = { on: boolean; variantB: boolean };

// Which look to draw. Never throws: if the settings cannot be read the old look is used, so the app always renders.
export async function getLook(): Promise<Look> {
  try {
    const v = await getSettings(["NEW_LOOK_MODE", "NEW_LOOK_ORANGE"], prisma);
    return { on: v.NEW_LOOK_MODE === true, variantB: v.NEW_LOOK_ORANGE === true };
  } catch {
    return { on: false, variantB: false };
  }
}

// The attributes and style for <html>. With the look OFF this is empty, so nothing about the old screens changes.
export function lookHtmlProps(look: Look): { "data-look"?: string; "data-brand"?: string; style?: Record<string, string> } {
  if (!look.on) return {};
  const style: Record<string, string> = {};
  for (const part of cssVariables(paletteFor(look.variantB)).split(";")) {
    const i = part.indexOf(":");
    style[part.slice(0, i)] = part.slice(i + 1);
  }
  return { "data-look": "new", "data-brand": look.variantB ? "b" : "a", style };
}
