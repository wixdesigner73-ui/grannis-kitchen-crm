// Disposition rules (requirements 5.1 and 5.4, docs/PLAN.md T9). Plain types shared by the pure rule functions
// and the screens. "Day" in every pause means a WORKING day of the agents' calendar (src/lib/calendar.ts).

export const RETRY_MODES = ["NEXT_WORKING_DAY_OTHER_WINDOW", "SAME_DAY_LATER_OR_NEXT_DAY", "FIXED_WORKING_DAYS", "NONE"] as const;
export type RetryMode = (typeof RETRY_MODES)[number];

export const STOP_REASONS = ["DONT_CALL_AGAIN", "COMPLAINT", "WRONG_NUMBER", "WHATSAPP_STOP"] as const;
export type StopReason = (typeof STOP_REASONS)[number];

export const STOP_REASON_LABELS: Record<StopReason, string> = {
  DONT_CALL_AGAIN: "Don't call again",
  COMPLAINT: "Complaint / issue with last order",
  WRONG_NUMBER: "Wrong number / not reachable",
  WHATSAPP_STOP: "WhatsApp STOP reply",
};

export type CallResult = "CONNECTED" | "BUSY" | "NO_ANSWER";

// The reasons an agent picks for "Not Interested" (requirements 5.1).
export const NOT_INTERESTED_REASONS = ["price", "taste", "health", "other"] as const;

export type RuleFields = {
  retryMode: RetryMode | null;
  retryAfterMinutes: number | null; // SAME_DAY_LATER_OR_NEXT_DAY: how much later the same day
  pauseWorkingDays: number | null; // FIXED_WORKING_DAYS
  attemptsBeforeLongPause: number | null; // NEXT_WORKING_DAY_OTHER_WINDOW: after this many no-answers in a row ...
  longPauseWorkingDays: number | null; // ... pause this many working days
  noteRequired: boolean;
  reasonRequired: boolean;
  callbackRequired: boolean;
  stopReason: StopReason | null; // the customer goes to the Stop list with this reason
  createsPendingSale: boolean; // used from T10
  earnsCommission: boolean; // used from T15
  pausesWhatsapp: boolean; // no bulk WhatsApp during the pause
  isFixedStop: boolean; // Don't Call Again, Wrong Number, Complaint: no pause box in Settings
};

export type DispositionRule = RuleFields & { key: string; label: string };

export const RULE_FIELD_NAMES: readonly (keyof RuleFields)[] = [
  "retryMode",
  "retryAfterMinutes",
  "pauseWorkingDays",
  "attemptsBeforeLongPause",
  "longPauseWorkingDays",
  "noteRequired",
  "reasonRequired",
  "callbackRequired",
  "stopReason",
  "createsPendingSale",
  "earnsCommission",
  "pausesWhatsapp",
  "isFixedStop",
];

export const EMPTY_RULE_FIELDS: RuleFields = {
  retryMode: null,
  retryAfterMinutes: null,
  pauseWorkingDays: null,
  attemptsBeforeLongPause: null,
  longPauseWorkingDays: null,
  noteRequired: false,
  reasonRequired: false,
  callbackRequired: false,
  stopReason: null,
  createsPendingSale: false,
  earnsCommission: false,
  pausesWhatsapp: false,
  isFixedStop: false,
};
