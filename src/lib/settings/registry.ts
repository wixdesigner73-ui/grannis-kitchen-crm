// The settings registry (docs/PLAN.md section 9, docs/GROUND_RULES.md rule 8).
//
// Every business number that docs/REQUIREMENTS.md calls a "setting" is defined HERE,
// once: its label, default (taken from the requirements), allowed range and who may
// edit it. Nothing else in the code may hard-code these numbers. Defaults live in
// code, so a database row exists only after someone saves a value.
//
// Pure module (no database): the loading/saving is in src/lib/settings/store.ts.

import { DEFAULT_SEGMENT_THRESHOLDS } from "@/lib/scoring";
import { can, effectiveRole, type EffectiveRole, type Permission } from "@/lib/permissions";
import { DEFAULT_LAYOUT, validateLayout, type WhatsappLayout } from "@/lib/whatsapp/layout";
import { decimalField, wholeNumberField, type FieldResult } from "@/lib/validation";
import type { Role } from "@/generated/prisma/enums";

type AnyRole = Role | EffectiveRole;

export type SettingSection =
  | "ORDERS_AND_CONTACT"
  | "SALES"
  | "OWNERSHIP"
  | "TARGETS_AND_TIMING"
  | "LEARNING"
  | "UPLOADS"
  | "WHATSAPP"
  | "COSTS"
  | "SWITCHES"
  | "EXISTING";

export const SECTION_ORDER: readonly SettingSection[] = [
  "ORDERS_AND_CONTACT",
  "SALES",
  "OWNERSHIP",
  "TARGETS_AND_TIMING",
  "LEARNING",
  "UPLOADS",
  "WHATSAPP",
  "COSTS",
  "SWITCHES",
];

export const SECTION_TITLES: Record<SettingSection, string> = {
  ORDERS_AND_CONTACT: "Orders and who may be contacted",
  SALES: "Pending sales",
  OWNERSHIP: "Agent-owned customers",
  TARGETS_AND_TIMING: "Targets and timing",
  LEARNING: "Learning and capacity",
  UPLOADS: "Report uploads",
  WHATSAPP: "WhatsApp daily file",
  COSTS: "Costs (Owner only)",
  SWITCHES: "Switches (Owner only)",
  EXISTING: "Existing settings",
};

export type SettingType = "int" | "decimal" | "boolean" | "time" | "text" | "json";

export type SettingDef<T> = {
  key: string;
  label: string;
  description: string;
  section: SettingSection;
  type: SettingType;
  default: T;
  unit?: string;
  min?: number;
  max?: number;
  // Who may change it (a permission from src/lib/permissions.ts).
  editPermission: Permission;
  // Hidden from everyone except the Owner (costs, switches).
  ownerOnly: boolean;
  // Shown on the Business settings screen (the three older settings have their own screen).
  onBusinessPage: boolean;
  // Accepts a stored JSON value or a form value; never throws.
  parse(raw: unknown): FieldResult<T>;
};

type Common = {
  key: string;
  label: string;
  description: string;
  section: SettingSection;
  unit?: string;
  editPermission?: Permission;
  ownerOnly?: boolean;
  onBusinessPage?: boolean;
};

const ok = <T>(value: T): FieldResult<T> => ({ ok: true, value });
const fail = (error: string): FieldResult<never> => ({ ok: false, error });

function base(c: Common) {
  return {
    key: c.key,
    label: c.label,
    description: c.description,
    section: c.section,
    unit: c.unit,
    editPermission: c.editPermission ?? ("settings.rules" as Permission),
    ownerOnly: c.ownerOnly ?? false,
    onBusinessPage: c.onBusinessPage ?? true,
  };
}

function intSetting(c: Common & { default: number; min: number; max: number }): SettingDef<number> {
  return {
    ...base(c),
    type: "int",
    default: c.default,
    min: c.min,
    max: c.max,
    parse: (raw) => {
      const result = wholeNumberField(raw, c.label, c.min, c.max, { required: true });
      return result.ok ? ok(result.value as number) : result;
    },
  };
}

// A decimal that may also be "not entered yet" (null), used for the Owner's cost numbers.
function optionalDecimalSetting(c: Common & { min: number; max: number }): SettingDef<number | null> {
  return {
    ...base(c),
    type: "decimal",
    default: null,
    min: c.min,
    max: c.max,
    parse: (raw) => decimalField(raw, c.label, c.min, c.max),
  };
}

function decimalSetting(c: Common & { default: number; min: number; max: number }): SettingDef<number> {
  return {
    ...base(c),
    type: "decimal",
    default: c.default,
    min: c.min,
    max: c.max,
    parse: (raw) => {
      const result = decimalField(raw, c.label, c.min, c.max, { required: true });
      return result.ok ? ok(result.value as number) : result;
    },
  };
}

function boolSetting(c: Common & { default: boolean }): SettingDef<boolean> {
  return {
    ...base(c),
    type: "boolean",
    default: c.default,
    parse: (raw) => {
      if (typeof raw === "boolean") return ok(raw);
      const text = typeof raw === "string" ? raw.trim().toLowerCase() : "";
      if (["true", "on", "1", "yes"].includes(text)) return ok(true);
      if (["false", "off", "0", "no"].includes(text)) return ok(false);
      return fail(`${c.label} must be On or Off.`);
    },
  };
}

function timeSetting(c: Common & { default: string }): SettingDef<string> {
  return {
    ...base(c),
    type: "time",
    default: c.default,
    parse: (raw) =>
      typeof raw === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(raw.trim())
        ? ok(raw.trim())
        : fail(`${c.label} must be a time like 07:00.`),
  };
}

// A text value that is a regular expression (it must compile).
function patternSetting(c: Common & { default: string }): SettingDef<string> {
  return {
    ...base(c),
    type: "text",
    default: c.default,
    parse: (raw) => {
      if (typeof raw !== "string" || raw.trim() === "") return fail(`${c.label} is required.`);
      const text = raw.trim();
      if (text.length > 200) return fail(`${c.label} must be at most 200 characters.`);
      try {
        new RegExp(text);
      } catch {
        return fail(`${c.label} is not a valid pattern.`);
      }
      return ok(text);
    },
  };
}

function whatsappLayoutSetting(c: Common): SettingDef<WhatsappLayout> {
  return {
    ...base(c),
    type: "json",
    default: DEFAULT_LAYOUT,
    parse: (raw) => {
      const result = validateLayout(raw);
      return result.ok ? ok(result.value) : fail(result.error);
    },
  };
}

// ---- the three settings that existed before the registry (values unchanged) ----------------

export type SegmentThresholds = typeof DEFAULT_SEGMENT_THRESHOLDS;

// Allowed range per segment threshold (whole numbers).
export const SEGMENT_THRESHOLD_LIMITS: Record<keyof SegmentThresholds, [number, number]> = {
  vipMinOrders: [1, 1000],
  vipMinLifetimeValue: [0, 1_000_000_000],
  loyalMinOrders: [1, 1000],
  regularMinOrders: [1, 1000],
  developingMinOrders: [1, 1000],
  dormantMinDays: [1, 3650],
  lostMinDays: [1, 3650],
  atRiskBufferDays: [0, 365],
};

const DEFAULT_LEAD_MIX: Record<string, number> = {
  REORDER_HIGH_VALUE: 20,
  FOLLOW_UP: 15,
  NO_ANSWER: 20,
  BUSY: 10,
  ALREADY_USING: 15,
  WHATSAPP_DETAILS: 10,
  WEBSITE_ORDER_OPPORTUNITY: 10,
  DORMANT_REACTIVATION: 15,
  OTHER_ELIGIBLE: 15,
};

function leadMixSetting(c: Common): SettingDef<Record<string, number>> {
  return {
    ...base(c),
    type: "json",
    default: DEFAULT_LEAD_MIX,
    parse: (raw) => {
      if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return fail(`${c.label} is not valid.`);
      const entries = Object.entries(raw as Record<string, unknown>);
      if (entries.length === 0 || entries.length > 30) return fail(`${c.label} must have between 1 and 30 categories.`);
      const out: Record<string, number> = {};
      for (const [key, value] of entries) {
        if (!/^[A-Z][A-Z0-9_]{1,49}$/.test(key)) return fail(`${c.label}: "${key}" is not a valid category.`);
        const n = wholeNumberField(value, `${c.label} (${key})`, 0, 1000, { required: true });
        if (!n.ok) return n;
        out[key] = n.value as number;
      }
      return ok(out);
    },
  };
}

function segmentThresholdsSetting(c: Common): SettingDef<SegmentThresholds> {
  return {
    ...base(c),
    type: "json",
    default: DEFAULT_SEGMENT_THRESHOLDS,
    parse: (raw) => {
      if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return fail(`${c.label} is not valid.`);
      const merged: SegmentThresholds = { ...DEFAULT_SEGMENT_THRESHOLDS };
      for (const field of Object.keys(DEFAULT_SEGMENT_THRESHOLDS) as (keyof SegmentThresholds)[]) {
        const value = (raw as Record<string, unknown>)[field];
        if (value === undefined || value === null || value === "") continue; // a missing field keeps its default
        const [min, max] = SEGMENT_THRESHOLD_LIMITS[field];
        const n = wholeNumberField(value, field, min, max, { required: true });
        if (!n.ok) return n;
        merged[field] = n.value as number;
      }
      if (merged.lostMinDays <= merged.dormantMinDays) {
        return fail("“Lost” must start later than “Dormant” (lostMinDays must be larger than dormantMinDays).");
      }
      return ok(merged);
    },
  };
}

// ---- the registry -----------------------------------------------------------------------------------

const OWNER_COST = { ownerOnly: true, editPermission: "costSettings.edit" as Permission };
const OWNER_SWITCH = { section: "SWITCHES" as SettingSection, ownerOnly: true, editPermission: "switches.manage" as Permission };

export const SETTINGS = {
  // -- orders and who may be contacted (requirements 4, 7)
  REPLACEMENT_LIMIT: intSetting({
    key: "REPLACEMENT_LIMIT", label: "Replacement limit", section: "ORDERS_AND_CONTACT", unit: "PKR",
    description: "An order with a total at or below this is a replacement (just the delivery charge): not a sale, not a reorder, no commission.",
    default: 250, min: 0, max: 100_000,
  }),
  RECENT_ORDER_DAYS: intSetting({
    key: "RECENT_ORDER_DAYS", label: "Recent order window", section: "ORDERS_AND_CONTACT", unit: "days",
    description: "A customer who ordered from any channel within this many days is not contacted.",
    default: 14, min: 0, max: 365,
  }),
  RECENTLY_CALLED_DAYS: intSetting({
    key: "RECENTLY_CALLED_DAYS", label: "Recently called window", section: "ORDERS_AND_CONTACT", unit: "days",
    description: "A customer called within this many days is not called again.",
    default: 3, min: 0, max: 365,
  }),
  FINAL_STATUS_BUFFER_DAYS: intSetting({
    key: "FINAL_STATUS_BUFFER_DAYS", label: "Final-status buffer", section: "ORDERS_AND_CONTACT", unit: "days",
    description: "Reorder messages wait until the last order is final, or this many days old.",
    default: 17, min: 0, max: 365,
  }),
  FIRST_REORDER_DAYS: intSetting({
    key: "FIRST_REORDER_DAYS", label: "First reorder after", section: "ORDERS_AND_CONTACT", unit: "days",
    description: "A customer with only one purchase has no reorder cycle yet; they become due this many days after delivery.",
    default: 30, min: 1, max: 365,
  }),
  STALE_ORDER_DAYS: intSetting({
    key: "STALE_ORDER_DAYS", label: "Stale in-progress order after", section: "ORDERS_AND_CONTACT", unit: "days",
    description: "An order still shipped or open after this many days is assumed to be old news: a shipped one counts as a delivered purchase, an open one is ignored. It no longer blocks contact.",
    default: 45, min: 7, max: 365,
  }),
  DRAFT_WINDOW_DAYS: intSetting({
    key: "DRAFT_WINDOW_DAYS", label: "Draft orders looked at", section: "ORDERS_AND_CONTACT", unit: "days",
    description: "A draft order (not confirmed in etaps) is not a sale. Drafts newer than this many days may still be real buyers, so they pause contact.",
    default: 30, min: 1, max: 365,
  }),
  DRAFT_BLOCK_DAYS: intSetting({
    key: "DRAFT_BLOCK_DAYS", label: "Draft order pause", section: "ORDERS_AND_CONTACT", unit: "days",
    description: "A customer with a recent draft order is not contacted until this many days after the draft's own date.",
    default: 14, min: 0, max: 365,
  }),
  UNRESOLVED_ORDER_ALERT_DAYS: intSetting({
    key: "UNRESOLVED_ORDER_ALERT_DAYS", label: "Unresolved order alert", section: "ORDERS_AND_CONTACT", unit: "days",
    description: "Orders still not final after this many days go on the manager's “check this” list.",
    default: 14, min: 1, max: 365,
  }),
  PURCHASE_MERGE_HOURS: intSetting({
    key: "PURCHASE_MERGE_HOURS", label: "Same-purchase window", section: "ORDERS_AND_CONTACT", unit: "hours",
    description: "Orders from the same phone within this many hours of the first one count as one purchase for reorder timing.",
    default: 24, min: 1, max: 168,
  }),
  WEBSITE_INVOICE_PATTERN: patternSetting({
    key: "WEBSITE_INVOICE_PATTERN", label: "Website invoice pattern", section: "ORDERS_AND_CONTACT",
    description: "Invoice numbers that match this pattern are Shopify-synced website orders (for example #12xxxx).",
    default: "^#?12\\d{4,}$",
  }),

  // -- pending sales (requirement 5.3)
  PENDING_SALE_MAX_DAYS_AHEAD: intSetting({
    key: "PENDING_SALE_MAX_DAYS_AHEAD", label: "Pending sale: furthest punch date", section: "SALES", unit: "days",
    description: "The order may be marked as to be punched in etaps at most this many days ahead.",
    default: 7, min: 0, max: 60,
  }),
  PENDING_SALE_GRACE_DAYS: intSetting({
    key: "PENDING_SALE_GRACE_DAYS", label: "Pending sale: grace after the punch date", section: "SALES", unit: "days",
    description: "A pending sale expires this many days after its punch date if no matching etaps order appears.",
    default: 2, min: 0, max: 30,
  }),
  UNDO_WINDOW_SECONDS: intSetting({
    key: "UNDO_WINDOW_SECONDS", label: "Undo window", section: "SALES", unit: "seconds",
    description: "How long an agent can undo the last disposition.",
    default: 120, min: 0, max: 3600,
  }),

  // -- agent-owned customers (requirement 7A)
  OWNERSHIP_WINDOW_DAYS: intSetting({
    key: "OWNERSHIP_WINDOW_DAYS", label: "Ownership window", section: "OWNERSHIP", unit: "days",
    description: "An owned customer with no call sale by the owner within this many days returns to the pool.",
    default: 60, min: 1, max: 730,
  }),
  OWNERSHIP_WARNING_DAY: intSetting({
    key: "OWNERSHIP_WARNING_DAY", label: "Ownership warning day", section: "OWNERSHIP", unit: "day",
    description: "Agent and manager see a “will be released” warning from this day of the window.",
    default: 45, min: 1, max: 730,
  }),
  OWNERSHIP_RELOCK_DAYS: intSetting({
    key: "OWNERSHIP_RELOCK_DAYS", label: "Wait before taking a customer back", section: "OWNERSHIP", unit: "days",
    description: "After a release the same agent cannot take the customer back for this many days.",
    default: 30, min: 0, max: 365,
  }),

  // -- targets and timing (requirements 3, 6)
  CARRY_FORWARD_MAX_WORKING_DAYS: intSetting({
    key: "CARRY_FORWARD_MAX_WORKING_DAYS", label: "Carry-forward limit", section: "TARGETS_AND_TIMING", unit: "working days",
    description: "An uncalled number stays with its agent on top of the next day's new numbers for at most this many working days, then goes back to the pool. Applies once the carry-forward switch is ON.",
    default: 3, min: 0, max: 30,
  }),
  AGENT_DAILY_TARGET_PKR: intSetting({
    key: "AGENT_DAILY_TARGET_PKR", label: "Agent daily sales target", section: "TARGETS_AND_TIMING", unit: "PKR",
    description: "The value target per agent per working day (claimed plus confirmed sales).",
    default: 100_000, min: 0, max: 100_000_000,
  }),
  LIST_GENERATION_TIME: timeSetting({
    key: "LIST_GENERATION_TIME", label: "Daily list time", section: "TARGETS_AND_TIMING",
    description: "When the daily lists are made on working days (Karachi time), once the previous day's report is loaded.",
    default: "07:00",
  }),
  ASSIGNMENT_RUN_TIME: timeSetting({
    key: "ASSIGNMENT_RUN_TIME", label: "Automatic assignment time", section: "TARGETS_AND_TIMING",
    description: "When the automatic daily assignment runs on working days (Karachi time), if the automatic switch is ON. If a run fails it is tried again every 10 minutes.",
    default: "08:30",
  }),
  LATE_REPORT_ALERT_TIME: timeSetting({
    key: "LATE_REPORT_ALERT_TIME", label: "Late-report alert time", section: "TARGETS_AND_TIMING",
    description: "If the daily report has not arrived by this time (Karachi), the manager gets a warning.",
    default: "07:00",
  }),

  // -- learning and capacity (requirements 6A, 7D)
  CALL_WINDOW_MINUTES: intSetting({
    key: "CALL_WINDOW_MINUTES", label: "Call time-window length", section: "LEARNING", unit: "minutes",
    description: "Duty hours are divided into windows of this length when learning the best time to call.",
    default: 90, min: 15, max: 240,
  }),
  BEST_TIME_MIN_CALLS: intSetting({
    key: "BEST_TIME_MIN_CALLS", label: "Calls needed to trust a customer's own pattern", section: "LEARNING", unit: "calls",
    description: "Until a customer has this many calls, similar customers' patterns are used.",
    default: 4, min: 1, max: 100,
  }),
  EXPLORATION_SHARE: decimalSetting({
    key: "EXPLORATION_SHARE", label: "Share of exploration calls", section: "LEARNING", unit: "0 to 1",
    description: "The share of calls placed in other time windows on purpose to learn (0.20 = 20 per cent).",
    default: 0.2, min: 0, max: 1,
  }),
  CAPACITY_LARGE_GAP_WEEKS: intSetting({
    key: "CAPACITY_LARGE_GAP_WEEKS", label: "Lasting gap before suggesting hiring", section: "LEARNING", unit: "weeks",
    description: "A gap between demand and capacity must last about this many weeks before hiring is suggested.",
    default: 4, min: 1, max: 52,
  }),

  // -- report uploads (requirement 3)
  UPLOAD_MAX_MB: intSetting({
    key: "UPLOAD_MAX_MB", label: "Largest report file", section: "UPLOADS", unit: "MB",
    description: "Report files bigger than this are rejected. The upper limit protects the server's memory.",
    default: 5, min: 1, max: 10,
  }),
  UPLOAD_MAX_ROWS: intSetting({
    key: "UPLOAD_MAX_ROWS", label: "Most rows in a report", section: "UPLOADS", unit: "rows",
    description: "Report files with more rows than this are rejected. The upper limit protects the server's memory.",
    default: 10_000, min: 100, max: 20_000,
  }),
  UPLOAD_RAW_RETENTION_DAYS: intSetting({
    key: "UPLOAD_RAW_RETENTION_DAYS", label: "Keep uploaded report files for", section: "UPLOADS", unit: "days",
    description: "The original report file is kept this long for re-checking, then only the stored copy is removed. The summary, issues and orders stay.",
    default: 90, min: 7, max: 365,
  }),

  // -- WhatsApp daily file (requirements 9). The file layout has its own screen.
  WHATSAPP_CONTROL_PCT: intSetting({
    key: "WHATSAPP_CONTROL_PCT", label: "Never-messaged control group", section: "WHATSAPP", unit: "per cent",
    description: "This share of customers is never sent WhatsApp messages, so the real effect of messaging can be measured. Agents still call them. Raising it only adds people.",
    default: 10, min: 0, max: 50,
  }),
  WHATSAPP_CREDIT_DAYS: intSetting({
    key: "WHATSAPP_CREDIT_DAYS", label: "WhatsApp credit window", section: "WHATSAPP", unit: "days",
    description: "An order from the same phone within this many days after the file was marked as sent is credited to WhatsApp.",
    default: 7, min: 1, max: 30,
  }),
  WHATSAPP_DAILY_MAX: intSetting({
    key: "WHATSAPP_DAILY_MAX", label: "Most customers in one daily file", section: "WHATSAPP", unit: "customers",
    description: "The daily file holds at most this many customers (the most overdue first).",
    default: 250, min: 1, max: 2000,
  }),
  WHATSAPP_MIN_GAP_DAYS: intSetting({
    key: "WHATSAPP_MIN_GAP_DAYS", label: "Days between WhatsApp messages", section: "WHATSAPP", unit: "days",
    description: "A customer is not messaged again within this many days of the last file they were in. It never stops agents calling.",
    default: 14, min: 0, max: 365,
  }),
  WHATSAPP_FILE_LAYOUT: whatsappLayoutSetting({
    key: "WHATSAPP_FILE_LAYOUT", label: "WhatsApp file layout", section: "WHATSAPP",
    description: "The columns of the daily file. Edited on the WhatsApp setup screen.",
    onBusinessPage: false,
  }),

  // -- OWNER ONLY: costs (requirements 5.4, 6A). Not entered yet = empty.
  GROSS_MARGIN_PCT: optionalDecimalSetting({
    key: "GROSS_MARGIN_PCT", label: "Gross margin on orders", section: "COSTS", unit: "per cent",
    description: "Used only for the Owner's cost-benefit view. Leave empty until you decide.",
    min: 0, max: 100, ...OWNER_COST,
  }),
  OVERTIME_RATE: optionalDecimalSetting({
    key: "OVERTIME_RATE", label: "Overtime rate", section: "COSTS", unit: "PKR per hour",
    description: "Used only for the Owner's cost-benefit view. Leave empty until you decide.",
    min: 0, max: 100_000, ...OWNER_COST,
  }),

  // -- OWNER ONLY: switches (docs/PLAN.md 13.6). All OFF: the old behaviour stays until the Owner turns one on.
  LEDGER_MODE: boolSetting({
    key: "LEDGER_MODE", label: "Ledger switch", ...OWNER_SWITCH,
    description: "ON: customer totals and “recent order” use etaps orders only. Turn on after the ledger has been checked against etaps.",
    default: false,
  }),
  RULES_MODE: boolSetting({
    key: "RULES_MODE", label: "Rules switch", ...OWNER_SWITCH,
    description: "ON: the Stop list, Wrong Number and Complaint outcomes and the new pause rules apply.",
    default: false,
  }),
  PENDING_SALES_MODE: boolSetting({
    key: "PENDING_SALES_MODE", label: "Pending-sales switch", ...OWNER_SWITCH,
    description: "ON: “Ordered” creates a pending sale instead of an order.",
    default: false,
  }),
  LISTS_MODE: boolSetting({
    key: "LISTS_MODE", label: "Lists switch", ...OWNER_SWITCH,
    description: "ON: the new eligibility-based daily lists and the calendar are used.",
    default: false,
  }),
  WORKSPACE_MODE: boolSetting({
    key: "WORKSPACE_MODE", label: "Call workspace switch", ...OWNER_SWITCH,
    description: "ON: agents use the new call popup.",
    default: false,
  }),
  WHATSAPP_MODE: boolSetting({
    key: "WHATSAPP_MODE", label: "WhatsApp switch", ...OWNER_SWITCH,
    description: "ON: the WhatsApp daily file is built and customers in today's batch are kept out of agent lists.",
    default: false,
  }),

  // T-SCHEDULE: the automatic daily assignment. OFF = nothing automatic; the Owner or Manager presses "Run now" as before.
  AUTO_ASSIGN_MODE: boolSetting({
    key: "AUTO_ASSIGN_MODE", label: "Automatic daily assignment switch", ...OWNER_SWITCH,
    description: "ON: the daily assignment runs by itself at the run time, Monday to Saturday (Karachi). Turn it on only after the scheduler is set up in Railway (docs/SCHEDULER.md).",
    default: false,
  }),

  // T-BRAND: the new look. OFF = today's screens exactly. The second switch picks the primary colour while the two variants are compared.
  NEW_LOOK_MODE: boolSetting({
    key: "NEW_LOOK_MODE", label: "New look switch", ...OWNER_SWITCH,
    description: "ON: the dark top bar with grouped menus, the branded login and the new colours. OFF: the screens as they were.",
    default: false,
  }),
  NEW_LOOK_ORANGE: boolSetting({
    key: "NEW_LOOK_ORANGE", label: "New look: orange variant", ...OWNER_SWITCH,
    description: "Only while the new look is ON. OFF = variant A (Grannis Kitchen terracotta). ON = variant B (Zcorebit orange).",
    default: false,
  }),

  // The carry-forward switch is turned on only from the Assignments screen, after its preview (hence not on the Business page).
  CARRY_FORWARD_MODE: boolSetting({
    key: "CARRY_FORWARD_MODE", label: "Carry-forward switch", ...OWNER_SWITCH, onBusinessPage: false,
    description: "ON: uncalled numbers are carried for at most the carry-forward limit and re-checked every morning; the rest go back to the pool.",
    default: false,
  }),

  // -- the three settings that existed before the registry (same keys, same values)
  DAILY_LEAD_TARGET_PER_AGENT: intSetting({
    key: "DAILY_LEAD_TARGET_PER_AGENT", label: "Daily lead target", section: "EXISTING", unit: "leads",
    description: "How many leads each agent gets per day until the value-based lists exist.",
    default: 130, min: 1, max: 1000, editPermission: "legacyAdmin.area", onBusinessPage: false,
  }),
  DAILY_LEAD_MIX_DEFAULTS: leadMixSetting({
    key: "DAILY_LEAD_MIX_DEFAULTS", label: "Daily lead mix", section: "EXISTING",
    description: "The mix of lead categories in a daily list.",
    editPermission: "legacyAdmin.area", onBusinessPage: false,
  }),
  SEGMENT_THRESHOLDS: segmentThresholdsSetting({
    key: "SEGMENT_THRESHOLDS", label: "Segment thresholds", section: "EXISTING",
    description: "The limits that sort customers into segments (VIP, Loyal, Dormant, Lost ...).",
    editPermission: "legacyAdmin.area", onBusinessPage: false,
  }),
} as const;

export type SettingKey = keyof typeof SETTINGS;
export type SettingValue<K extends SettingKey> = (typeof SETTINGS)[K] extends SettingDef<infer T> ? T : never;

export const SETTING_KEYS = Object.keys(SETTINGS) as SettingKey[];
export const SWITCH_KEYS = SETTING_KEYS.filter((k) => SETTINGS[k].section === "SWITCHES");

export function isSettingKey(value: unknown): value is SettingKey {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(SETTINGS, value);
}

export function definitionOf<K extends SettingKey>(key: K): SettingDef<SettingValue<K>> {
  return SETTINGS[key] as unknown as SettingDef<SettingValue<K>>;
}

// ---- who sees and edits what -----------------------------------------------------------------------------

// Owner-only settings are invisible to everyone else; the rest are visible to those who may edit rules.
export function canViewSetting(role: AnyRole, key: SettingKey): boolean {
  const def = SETTINGS[key];
  if (def.ownerOnly) return effectiveRole(role) === "OWNER";
  return can(role, def.editPermission) || can(role, "settings.rules");
}

export function canEditSetting(role: AnyRole, key: SettingKey): boolean {
  return can(role, SETTINGS[key].editPermission);
}

// The audit action for a change of this setting. Costs and switches are Owner-only
// entries (the Manager's audit view leaves them out).
export function auditActionFor(key: SettingKey): "COST_SETTING_CHANGED" | "SWITCH_CHANGED" | "SETTING_CHANGED" {
  const section = SETTINGS[key].section;
  if (section === "COSTS") return "COST_SETTING_CHANGED";
  if (section === "SWITCHES") return "SWITCH_CHANGED";
  return "SETTING_CHANGED";
}

// ---- rules that involve several settings ------------------------------------------------------------------------

export function crossCheck(values: { OWNERSHIP_WARNING_DAY: number; OWNERSHIP_WINDOW_DAYS: number }): string | null {
  if (values.OWNERSHIP_WARNING_DAY >= values.OWNERSHIP_WINDOW_DAYS) {
    return "The ownership warning day must be earlier than the ownership window.";
  }
  return null;
}
