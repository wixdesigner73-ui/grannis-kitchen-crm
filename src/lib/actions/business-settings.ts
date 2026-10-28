"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/dal";
import { getSettings, isSwitchOn, setSetting } from "@/lib/settings/store";
import {
  SECTION_ORDER,
  SETTINGS,
  SETTING_KEYS,
  canEditSetting,
  crossCheck,
  isSettingKey,
  type SettingKey,
  type SettingSection,
} from "@/lib/settings/registry";

export type BusinessSettingsState = { error?: string; success?: string } | undefined;

// Saves the settings of ONE section of the Business settings screen. Everything is
// checked on the server: the person must be allowed to edit each setting they send
// (a form that carries a field the person may not change is refused as a whole),
// every value must be valid, and nothing is written unless all of them are. Changes
// are audited with the old and the new value (costs and switches as Owner-only entries).
export async function saveBusinessSettings(_state: BusinessSettingsState, formData: FormData): Promise<BusinessSettingsState> {
  const session = await requirePermission("settings.rules");
  const role = session.user.effectiveRole;

  const section = formData.get("section");
  if (typeof section !== "string" || !(SECTION_ORDER as readonly string[]).includes(section)) {
    return { error: "Unknown section." };
  }

  // A tampered form: any registry key in the request that this person may not edit.
  for (const name of new Set(formData.keys())) {
    if (isSettingKey(name) && !canEditSetting(role, name)) {
      return { error: `You are not allowed to change “${SETTINGS[name].label}”. Nothing was saved.` };
    }
  }

  const keys = SETTING_KEYS.filter(
    (key) => SETTINGS[key].section === (section as SettingSection) && SETTINGS[key].onBusinessPage && canEditSetting(role, key)
  );
  if (keys.length === 0) return { error: "You cannot change anything in this section." };

  // Validate everything first; write nothing unless every value is fine.
  const submitted = new Map<SettingKey, { raw: unknown; value: unknown }>();
  for (const key of keys) {
    const raw = formData.get(key);
    if (raw === null) continue; // a field that was not sent is left as it is
    const parsed = SETTINGS[key].parse(raw);
    if (!parsed.ok) return { error: parsed.error };
    submitted.set(key, { raw, value: parsed.value });
  }

  // The rules switch is turned ON only from the Disposition rules screen: turning it on also runs a one-time, audited
  // step (two new rules, a Stop list entry for every blacklisted customer) that the Owner must see first. Turning it
  // OFF is allowed here and removes nothing.
  if (submitted.get("RULES_MODE")?.value === true && !(await isSwitchOn("RULES_MODE", prisma))) {
    return { error: "Turn the new rules on from the Disposition rules screen, where you see what it will change first. Nothing was saved." };
  }

  // The rule that involves two settings, using the saved value for one not in this form.
  const saved = (await getSettings(["OWNERSHIP_WINDOW_DAYS", "OWNERSHIP_WARNING_DAY"], prisma)) as { OWNERSHIP_WINDOW_DAYS: number; OWNERSHIP_WARNING_DAY: number };
  const crossProblem = crossCheck({
    OWNERSHIP_WINDOW_DAYS: (submitted.get("OWNERSHIP_WINDOW_DAYS")?.value as number | undefined) ?? saved.OWNERSHIP_WINDOW_DAYS,
    OWNERSHIP_WARNING_DAY: (submitted.get("OWNERSHIP_WARNING_DAY")?.value as number | undefined) ?? saved.OWNERSHIP_WARNING_DAY,
  });
  if (crossProblem) return { error: crossProblem };

  const changedLabels: string[] = [];
  await prisma.$transaction(async (tx) => {
    for (const [key, { raw }] of submitted) {
      const result = await setSetting(key, raw, { id: session.user.id }, tx);
      if (result.ok && result.changed) changedLabels.push(SETTINGS[key].label);
    }
  });

  revalidatePath("/admin/business-settings");
  if (changedLabels.length === 0) return { success: "Nothing changed." };
  return { success: `Saved: ${changedLabels.join(", ")}.` };
}
