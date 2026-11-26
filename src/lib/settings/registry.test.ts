import { describe, expect, it } from "vitest";
import { PERMISSIONS } from "@/lib/permissions";
import {
  SECTION_ORDER,
  SETTINGS,
  SETTING_KEYS,
  SWITCH_KEYS,
  auditActionFor,
  canEditSetting,
  canViewSetting,
  crossCheck,
  definitionOf,
  isSettingKey,
  type SettingKey,
} from "@/lib/settings/registry";

describe("the registry is consistent", () => {
  it("every definition's key matches its position, and keys are unique", () => {
    for (const key of SETTING_KEYS) expect(SETTINGS[key].key).toBe(key);
    expect(new Set(SETTING_KEYS).size).toBe(SETTING_KEYS.length);
  });

  it("every default passes its own validation (a fresh system is valid)", () => {
    for (const key of SETTING_KEYS) {
      const def = definitionOf(key);
      const parsed = def.parse(def.default);
      expect(parsed.ok, `${key}: ${parsed.ok ? "" : parsed.error}`).toBe(true);
    }
  });

  it("every setting has a label and a description, and a known section", () => {
    for (const key of SETTING_KEYS) {
      const def = SETTINGS[key];
      expect(def.label.length).toBeGreaterThan(2);
      expect(def.description.length).toBeGreaterThan(10);
      expect([...SECTION_ORDER, "EXISTING"]).toContain(def.section);
    }
  });

  it("every edit permission exists in the permission matrix", () => {
    for (const key of SETTING_KEYS) expect(Object.keys(PERMISSIONS)).toContain(SETTINGS[key].editPermission);
  });
});

describe("defaults come from docs/REQUIREMENTS.md (ground rule 8)", () => {
  it.each([
    ["REPLACEMENT_LIMIT", 250],
    ["RECENT_ORDER_DAYS", 14],
    ["RECENTLY_CALLED_DAYS", 3],
    ["FINAL_STATUS_BUFFER_DAYS", 17],
    ["UNRESOLVED_ORDER_ALERT_DAYS", 14],
    ["PURCHASE_MERGE_HOURS", 24],
    ["PENDING_SALE_MAX_DAYS_AHEAD", 7],
    ["PENDING_SALE_GRACE_DAYS", 2],
    ["UNDO_WINDOW_SECONDS", 120],
    ["OWNERSHIP_WINDOW_DAYS", 60],
    ["OWNERSHIP_WARNING_DAY", 45],
    ["OWNERSHIP_RELOCK_DAYS", 30],
    ["AGENT_DAILY_TARGET_PKR", 100000],
    ["LIST_GENERATION_TIME", "07:00"],
    ["ASSIGNMENT_RUN_TIME", "08:30"],
    ["LATE_REPORT_ALERT_TIME", "07:00"],
    ["CALL_WINDOW_MINUTES", 90],
    ["BEST_TIME_MIN_CALLS", 4],
    ["EXPLORATION_SHARE", 0.2],
    ["CAPACITY_LARGE_GAP_WEEKS", 4],
    ["FIRST_REORDER_DAYS", 30],
    ["STALE_ORDER_DAYS", 45],
    ["DRAFT_WINDOW_DAYS", 30],
    ["DRAFT_BLOCK_DAYS", 14],
    ["UPLOAD_MAX_MB", 5],
    ["UPLOAD_MAX_ROWS", 10000],
    ["UPLOAD_RAW_RETENTION_DAYS", 90],
    ["WHATSAPP_CONTROL_PCT", 10],
    ["WHATSAPP_CREDIT_DAYS", 7],
    ["WHATSAPP_DAILY_MAX", 250],
    ["WHATSAPP_MIN_GAP_DAYS", 14],
    ["DAILY_LEAD_TARGET_PER_AGENT", 130],
  ] as [SettingKey, unknown][])("%s = %j", (key, expected) => {
    expect(SETTINGS[key].default).toEqual(expected);
  });

  it("the upload caps cannot be raised into a memory crash (measured in T8a-2)", () => {
    const mb = SETTINGS.UPLOAD_MAX_MB.parse(11);
    const rows = SETTINGS.UPLOAD_MAX_ROWS.parse(20_001);
    expect(mb.ok).toBe(false);
    expect(rows.ok).toBe(false);
    expect(SETTINGS.UPLOAD_MAX_MB.parse(10).ok).toBe(true);
    expect(SETTINGS.UPLOAD_MAX_ROWS.parse(20_000).ok).toBe(true);
    expect(SETTINGS.UPLOAD_MAX_ROWS.parse(99).ok).toBe(false);
  });

  it("the website invoice pattern matches website invoices and not hand-punched ones", () => {
    const pattern = new RegExp(SETTINGS.WEBSITE_INVOICE_PATTERN.default);
    expect(pattern.test("#123456")).toBe(true);
    expect(pattern.test("123456")).toBe(true);
    expect(pattern.test("2026/11444")).toBe(false);
  });

  it("the three older settings keep their exact defaults", () => {
    expect(SETTINGS.DAILY_LEAD_MIX_DEFAULTS.default).toEqual({
      REORDER_HIGH_VALUE: 20, FOLLOW_UP: 15, NO_ANSWER: 20, BUSY: 10, ALREADY_USING: 15,
      WHATSAPP_DETAILS: 10, WEBSITE_ORDER_OPPORTUNITY: 10, DORMANT_REACTIVATION: 15, OTHER_ELIGIBLE: 15,
    });
    expect(SETTINGS.SEGMENT_THRESHOLDS.default).toEqual({
      vipMinOrders: 8, vipMinLifetimeValue: 20000, loyalMinOrders: 5, regularMinOrders: 3,
      developingMinOrders: 2, dormantMinDays: 60, lostMinDays: 120, atRiskBufferDays: 5,
    });
  });
});

describe("T-TEAM settings", () => {
  it("the carry-forward limit defaults to 3 working days and the Manager may change it", () => {
    expect(SETTINGS.CARRY_FORWARD_MAX_WORKING_DAYS.default).toBe(3);
    expect(canEditSetting("MANAGER", "CARRY_FORWARD_MAX_WORKING_DAYS")).toBe(true);
    expect(canEditSetting("AGENT", "CARRY_FORWARD_MAX_WORKING_DAYS")).toBe(false);
    expect(SETTINGS.CARRY_FORWARD_MAX_WORKING_DAYS.parse(0).ok).toBe(true);
    expect(SETTINGS.CARRY_FORWARD_MAX_WORKING_DAYS.parse(31).ok).toBe(false);
  });
  it("the carry-forward switch is not on the Business settings page (it has its own preview)", () => {
    expect(SETTINGS.CARRY_FORWARD_MODE.onBusinessPage).toBe(false);
  });
});

describe("switches and Owner-only settings", () => {
  it("there are seven switches and all default to OFF", () => {
    expect(SWITCH_KEYS.sort()).toEqual(["AUTO_ASSIGN_MODE", "CARRY_FORWARD_MODE", "LEDGER_MODE", "LISTS_MODE", "NEW_LOOK_MODE", "NEW_LOOK_ORANGE", "PENDING_SALES_MODE", "RULES_MODE", "WHATSAPP_MODE", "WORKSPACE_MODE"]);
    for (const key of SWITCH_KEYS) expect(SETTINGS[key].default).toBe(false);
  });

  it("switches and cost settings are Owner-only to see and to edit; the Manager gets neither", () => {
    for (const key of [...SWITCH_KEYS, "GROSS_MARGIN_PCT", "OVERTIME_RATE"] as SettingKey[]) {
      expect(SETTINGS[key].ownerOnly).toBe(true);
      expect(canViewSetting("OWNER", key)).toBe(true);
      expect(canViewSetting("ADMIN", key)).toBe(true);
      expect(canEditSetting("OWNER", key)).toBe(true);
      for (const role of ["MANAGER", "AGENT", "WHATSAPP_OPERATOR"] as const) {
        expect(canViewSetting(role, key), `${role} sees ${key}`).toBe(false);
        expect(canEditSetting(role, key), `${role} edits ${key}`).toBe(false);
      }
    }
  });

  it("cost numbers start empty (not entered), so cost comparisons stay off until the Owner decides", () => {
    expect(SETTINGS.GROSS_MARGIN_PCT.default).toBeNull();
    expect(SETTINGS.OVERTIME_RATE.default).toBeNull();
  });

  it("the Manager and the Owner can see and edit the ordinary business settings; agents and operators cannot", () => {
    for (const role of ["OWNER", "MANAGER"] as const) {
      expect(canViewSetting(role, "REPLACEMENT_LIMIT")).toBe(true);
      expect(canEditSetting(role, "REPLACEMENT_LIMIT")).toBe(true);
    }
    for (const role of ["AGENT", "WHATSAPP_OPERATOR"] as const) {
      expect(canViewSetting(role, "REPLACEMENT_LIMIT")).toBe(false);
      expect(canEditSetting(role, "REPLACEMENT_LIMIT")).toBe(false);
    }
  });

  it("the three older settings stay editable on their own screen by the Owner only", () => {
    for (const key of ["DAILY_LEAD_TARGET_PER_AGENT", "DAILY_LEAD_MIX_DEFAULTS", "SEGMENT_THRESHOLDS"] as SettingKey[]) {
      expect(SETTINGS[key].onBusinessPage).toBe(false);
      expect(canEditSetting("OWNER", key)).toBe(true);
      expect(canEditSetting("MANAGER", key)).toBe(false);
    }
  });

  it("audit actions: costs and switches are flagged Owner-only entries", () => {
    expect(auditActionFor("GROSS_MARGIN_PCT")).toBe("COST_SETTING_CHANGED");
    expect(auditActionFor("LEDGER_MODE")).toBe("SWITCH_CHANGED");
    expect(auditActionFor("REPLACEMENT_LIMIT")).toBe("SETTING_CHANGED");
  });

  it("isSettingKey accepts only real keys (no prototype tricks)", () => {
    expect(isSettingKey("LEDGER_MODE")).toBe(true);
    expect(isSettingKey("toString")).toBe(false);
    expect(isSettingKey("__proto__")).toBe(false);
    expect(isSettingKey(5)).toBe(false);
  });
});

describe("validation of form and stored values", () => {
  it("whole numbers: range, NaN and garbage are refused", () => {
    const def = SETTINGS.REPLACEMENT_LIMIT;
    expect(def.parse("300")).toEqual({ ok: true, value: 300 });
    expect(def.parse(300)).toEqual({ ok: true, value: 300 });
    for (const bad of ["", "abc", "NaN", "-1", "100001", "2.5", "1e3", null, undefined]) {
      expect(def.parse(bad).ok, String(bad)).toBe(false);
    }
  });

  it("the error names the setting and the allowed range", () => {
    const r = SETTINGS.UNDO_WINDOW_SECONDS.parse("5000");
    expect(r).toEqual({ ok: false, error: "Undo window must be between 0 and 3600." });
  });

  it("decimals: exploration share is 0 to 1 with at most two decimals", () => {
    expect(SETTINGS.EXPLORATION_SHARE.parse("0.25")).toEqual({ ok: true, value: 0.25 });
    expect(SETTINGS.EXPLORATION_SHARE.parse("1.5").ok).toBe(false);
    expect(SETTINGS.EXPLORATION_SHARE.parse("0.123").ok).toBe(false);
    expect(SETTINGS.EXPLORATION_SHARE.parse("").ok).toBe(false);
  });

  it("optional decimals: blank means not entered", () => {
    expect(SETTINGS.GROSS_MARGIN_PCT.parse("")).toEqual({ ok: true, value: null });
    expect(SETTINGS.GROSS_MARGIN_PCT.parse(null)).toEqual({ ok: true, value: null });
    expect(SETTINGS.GROSS_MARGIN_PCT.parse("35.5")).toEqual({ ok: true, value: 35.5 });
    expect(SETTINGS.GROSS_MARGIN_PCT.parse("101").ok).toBe(false);
    expect(SETTINGS.GROSS_MARGIN_PCT.parse("abc").ok).toBe(false);
  });

  it("switches accept On/Off in the usual spellings and refuse anything else", () => {
    const def = SETTINGS.LEDGER_MODE;
    for (const on of [true, "true", "on", "ON", "1", "yes"]) expect(def.parse(on)).toEqual({ ok: true, value: true });
    for (const off of [false, "false", "off", "0", "no"]) expect(def.parse(off)).toEqual({ ok: true, value: false });
    for (const bad of ["", "maybe", 2, null, undefined]) expect(def.parse(bad).ok, String(bad)).toBe(false);
  });

  it("times must be HH:mm", () => {
    const def = SETTINGS.LIST_GENERATION_TIME;
    expect(def.parse("07:30")).toEqual({ ok: true, value: "07:30" });
    for (const bad of ["7:30", "24:00", "07:60", "0730", "", "noon", 730]) expect(def.parse(bad).ok, String(bad)).toBe(false);
  });

  it("the invoice pattern must be a valid regular expression", () => {
    expect(SETTINGS.WEBSITE_INVOICE_PATTERN.parse("^#?12\\d+$").ok).toBe(true);
    expect(SETTINGS.WEBSITE_INVOICE_PATTERN.parse("([").ok).toBe(false);
    expect(SETTINGS.WEBSITE_INVOICE_PATTERN.parse("").ok).toBe(false);
    expect(SETTINGS.WEBSITE_INVOICE_PATTERN.parse("x".repeat(201)).ok).toBe(false);
  });

  it("segment thresholds: partial input keeps the defaults, ranges are enforced, Lost must be after Dormant", () => {
    const def = SETTINGS.SEGMENT_THRESHOLDS;
    const ok = def.parse({ dormantMinDays: "90" });
    expect(ok.ok && ok.value.dormantMinDays).toBe(90);
    expect(ok.ok && ok.value.vipMinOrders).toBe(8);
    expect(def.parse({ dormantMinDays: "500" }).ok).toBe(false); // lost (120) would no longer be after dormant
    expect(def.parse({ vipMinOrders: "0" }).ok).toBe(false);
    expect(def.parse({ atRiskBufferDays: "abc" }).ok).toBe(false);
    expect(def.parse(null).ok).toBe(false);
    expect(def.parse([]).ok).toBe(false);
  });

  it("lead mix: category names and counts are checked", () => {
    const def = SETTINGS.DAILY_LEAD_MIX_DEFAULTS;
    expect(def.parse({ FOLLOW_UP: 10, NO_ANSWER: "20" })).toEqual({ ok: true, value: { FOLLOW_UP: 10, NO_ANSWER: 20 } });
    expect(def.parse({}).ok).toBe(false);
    expect(def.parse({ "bad key": 1 }).ok).toBe(false);
    expect(def.parse({ FOLLOW_UP: -1 }).ok).toBe(false);
    expect(def.parse({ FOLLOW_UP: "x" }).ok).toBe(false);
    expect(def.parse("text").ok).toBe(false);
  });

  it("an older stored value that is no longer valid is refused by parse (the store then uses the default)", () => {
    expect(SETTINGS.DAILY_LEAD_TARGET_PER_AGENT.parse(0).ok).toBe(false);
    expect(SETTINGS.DAILY_LEAD_TARGET_PER_AGENT.parse(130)).toEqual({ ok: true, value: 130 });
  });
});

describe("crossCheck", () => {
  it("the ownership warning must come before the window ends", () => {
    expect(crossCheck({ OWNERSHIP_WARNING_DAY: 45, OWNERSHIP_WINDOW_DAYS: 60 })).toBeNull();
    expect(crossCheck({ OWNERSHIP_WARNING_DAY: 60, OWNERSHIP_WINDOW_DAYS: 60 })).toMatch(/earlier/);
    expect(crossCheck({ OWNERSHIP_WARNING_DAY: 70, OWNERSHIP_WINDOW_DAYS: 60 })).toMatch(/earlier/);
  });
});
