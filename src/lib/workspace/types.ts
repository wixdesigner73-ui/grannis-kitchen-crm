// What the server sends to the call workspace (plain data only: strings, numbers, booleans).
import type { Badge } from "@/lib/workspace/badges";
import type { QueueGroup } from "@/lib/workspace/queue";

export type QueueEntry = {
  customerId: string;
  name: string;
  phone: string;
  group: QueueGroup;
  reason: string; // the one line: why this number is on the list
  statusLabel: string;
  lastOutcome: string | null;
  skipped: boolean;
};

export type PopupOrder = { id: string; dateText: string; amount: number; status: string; channel: string; voided: boolean; items: { name: string; quantity: number }[] };
export type PopupCall = { id: string; dateText: string; outcomeLabel: string; notes: string | null; agentName: string; correctionText: string | null };

export type PopupData = {
  customerId: string;
  name: string;
  phone: string;
  reason: string;
  badges: Badge[];
  orders: PopupOrder[];
  calls: PopupCall[];
  lastOrderItems: { productId: string; quantity: number }[]; // the latest order that has not been voided ("Same as last order")
};

export type OpenResult =
  | { ok: true; data: PopupData }
  | { ok: false; blocked: true; name: string; message: string } // not callable any more: say why and move on
  | { ok: false; blocked?: false; error: string };

export type SearchHit = {
  customerId: string;
  name: string;
  phone: string;
  mine: boolean; // one of the agent's own numbers
  note: string; // "On your list", "Worked today", "Not on your list - owned by Sara"
};

export type SearchResult = { ok: true; hits: SearchHit[]; hint: string | null } | { ok: false; error: string };
