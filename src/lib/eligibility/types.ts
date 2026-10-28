// Who may be contacted (requirements 7, docs/PLAN.md section 7). Plain types for the pure eligibility function, the
// timing function and the explanation page.

import type { OrderState } from "@/lib/ledger/order-state";
import type { CallResult, StopReason } from "@/lib/rules/types";
import type { DateKey } from "@/lib/time";

export type Channel = "CALL" | "WHATSAPP";
export type Group = "NORMAL" | "RETURN_FOLLOWUP";

export type ReasonCode =
  | "INVALID_PHONE"
  | "TEST_PHONE"
  | "STOP_LIST"
  | "PENDING_SALE"
  | "LEGACY_CALL_SALE"
  | "RECENT_ORDER"
  | "ORDER_IN_PROGRESS"
  | "RECENTLY_CALLED"
  | "PAUSED"
  | "WEBSITE_WAIT"
  | "IN_AGENT_LIST_TODAY"
  | "IN_WHATSAPP_LIST_TODAY"
  | "CONTROL_GROUP"
  | "WHATSAPP_EXCLUDED"
  | "RECENTLY_MESSAGED"
  | "OWNER_PROTECTION"
  | "NOT_DUE"
  | "LAST_ORDER_CANCELLED_OR_RETURNED";

export type Reason = {
  code: ReasonCode;
  label: string;
  detail: string; // a plain sentence for the manager
  until: DateKey | null; // the day the reason ends, when it ends by itself
  blocks: Channel[]; // empty = informational (it does not block, it routes)
};

// An order as the rules see it. Orders of the older "Ordered" call outcome carry isSynthetic; test orders and
// orders superseded by an etaps order are not passed in at all.
export type OrderFact = {
  id: string;
  orderDate: Date;
  state: OrderState;
  isReplacement: boolean;
  isSynthetic: boolean;
  deliveredAt: Date | null;
  total: number;
  channel: string | null;
  invoiceNo: string | null;
};

export type CallFact = { at: Date; outcomeKey: string; result: CallResult | null; voided: boolean };

export type PendingSaleFact = { status: "PENDING" | "CONFIRMED" | "EXPIRED" | "CANCELLED"; expectedPunchDate: DateKey; expiresAfter: DateKey; agentName: string | null };

export type EligibilityInput = {
  customer: { id: string; name: string; phoneStatus: "VALID" | "INVALID"; phoneE164: string | null; isTestPhone: boolean; controlGroup: boolean };
  stopEntries: { reason: StopReason; addedAt: Date; note: string | null }[]; // ACTIVE entries only
  pendingSales: PendingSaleFact[]; // from T10; empty until then
  orders: OrderFact[];
  calls: CallFact[];
  pauses: { callUntil: DateKey | null; whatsappUntil: DateKey | null; reasonKey: string | null };
  today: { inAgentList: boolean; inWhatsappList: boolean };
  ownership: { ownerName: string; ownerOnDuty: boolean; protectedUntil: DateKey | null } | null; // from T12; null until then
  // T17 (optional so older callers and tests keep working)
  whatsappExcluded?: { label: string; since: Date } | null; // on an agent's regular-customer list: never messaged
  lastWhatsappSentAt?: Date | null; // when a WhatsApp file with them in it was marked as sent
};

export type EligibilityConfig = {
  recentOrderDays: number; // RECENT_ORDER_DAYS (14)
  recentlyCalledDays: number; // RECENTLY_CALLED_DAYS (3)
  finalStatusBufferDays: number; // FINAL_STATUS_BUFFER_DAYS (17)
  firstReorderDays: number; // FIRST_REORDER_DAYS (30)
  pendingSalesMode: boolean; // PENDING_SALES_MODE: while OFF the older "Ordered" outcome counts as a sale
  whatsappMinGapDays?: number; // WHATSAPP_MIN_GAP_DAYS (14): WhatsApp only, never blocks calls
};

export type DueResult = {
  due: boolean;
  reason: "DUE" | "NOT_YET_DUE" | "NOT_SETTLED" | "NO_PURCHASE";
  dueOn: DateKey | null; // the day they become due (or became due)
  basis: "CYCLE" | "FIRST_REORDER" | null;
  cycleDays: number | null;
  detail: string;
};

export type EligibilityResult = {
  channel: Channel;
  eligible: boolean;
  group: Group;
  reasons: Reason[];
  explain: string[]; // one sentence per reason, same order
  due: DueResult;
};
