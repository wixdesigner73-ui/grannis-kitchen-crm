import { Prisma } from "@/generated/prisma/client";
import { writeAudit } from "@/lib/audit";
import type { EffectiveRole } from "@/lib/permissions";
import type { Role } from "@/generated/prisma/enums";
import {
  SETTINGS,
  SETTING_KEYS,
  auditActionFor,
  canEditSetting,
  canViewSetting,
  definitionOf,
  type SettingKey,
  type SettingSection,
  type SettingType,
  type SettingValue,
} from "@/lib/settings/registry";

// Database side of the settings registry (src/lib/settings/registry.ts has the
// definitions). The caller passes the Prisma client or a transaction, so this file
// never opens its own connection and stays easy to test.

type Db = Prisma.TransactionClient;

const clone = <T>(value: T): T => (typeof value === "object" && value !== null ? structuredClone(value) : value);

// The effective value: what was saved, or the default from the requirements.
// A stored value that no longer passes validation never breaks the app: the default applies.
export async function getSetting<K extends SettingKey>(key: K, db: Db): Promise<SettingValue<K>> {
  const def = definitionOf(key);
  const row = await db.setting.findUnique({ where: { key } });
  if (!row) return clone(def.default);
  const parsed = def.parse(row.value);
  if (!parsed.ok) {
    console.warn(`[settings] the saved value of ${key} is not valid; using the default`);
    return clone(def.default);
  }
  return parsed.value;
}

export async function getSettings(keys: readonly SettingKey[], db: Db): Promise<Record<string, unknown>> {
  const rows = await db.setting.findMany({ where: { key: { in: [...keys] } } });
  const stored = new Map(rows.map((row) => [row.key, row.value]));
  const out: Record<string, unknown> = {};
  for (const key of keys) {
    const def = SETTINGS[key];
    const parsed = stored.has(key) ? def.parse(stored.get(key)) : null;
    out[key] = parsed && parsed.ok ? parsed.value : clone(def.default);
  }
  return out;
}

export async function isSwitchOn(key: "LEDGER_MODE" | "RULES_MODE" | "PENDING_SALES_MODE" | "LISTS_MODE" | "WORKSPACE_MODE" | "WHATSAPP_MODE" | "CARRY_FORWARD_MODE" | "NEW_LOOK_MODE" | "NEW_LOOK_ORANGE" | "AUTO_ASSIGN_MODE", db: Db): Promise<boolean> {
  return getSetting(key, db);
}

export type SetSettingResult = { ok: true; changed: boolean; value: unknown } | { ok: false; error: string };

// Validates, saves and audits one setting. Nothing is written if the value is not
// valid or did not change. The audit entry holds the old and the new value.
export async function setSetting(
  key: SettingKey,
  raw: unknown,
  actor: { id: string },
  db: Db,
  options: { auditAction?: string } = {}
): Promise<SetSettingResult> {
  const def = SETTINGS[key];
  const parsed = def.parse(raw);
  if (!parsed.ok) return { ok: false, error: parsed.error };

  const current = await getSetting(key, db);
  if (JSON.stringify(parsed.value) === JSON.stringify(current)) return { ok: true, changed: false, value: parsed.value };

  const stored = parsed.value === null ? Prisma.JsonNull : (parsed.value as Prisma.InputJsonValue);
  await db.setting.upsert({
    where: { key },
    update: { value: stored },
    create: { key, value: stored },
  });
  await writeAudit(db, {
    actorId: actor.id,
    action: options.auditAction ?? auditActionFor(key),
    targetType: "Setting",
    targetId: key,
    before: { value: current },
    after: { value: parsed.value },
  });
  return { ok: true, changed: true, value: parsed.value };
}

// ---- what a screen shows to a given role ---------------------------------------------------------------

export type SettingView = {
  key: SettingKey;
  label: string;
  description: string;
  section: SettingSection;
  type: SettingType;
  unit?: string;
  min?: number;
  max?: number;
  value: unknown;
  default: unknown;
  canEdit: boolean;
  ownerOnly: boolean;
};

// Only the settings this role may see (owner-only ones are never returned to anyone else),
// with their current values. Used by the Business settings screen.
export async function getSettingViewsForRole(role: Role | EffectiveRole, db: Db): Promise<SettingView[]> {
  const keys = SETTING_KEYS.filter((key) => SETTINGS[key].onBusinessPage && canViewSetting(role, key));
  const values = await getSettings(keys, db);
  return keys.map((key) => {
    const def = SETTINGS[key];
    return {
      key,
      label: def.label,
      description: def.description,
      section: def.section,
      type: def.type,
      unit: def.unit,
      min: def.min,
      max: def.max,
      value: values[key],
      default: def.default,
      canEdit: canEditSetting(role, key),
      ownerOnly: def.ownerOnly,
    };
  });
}
