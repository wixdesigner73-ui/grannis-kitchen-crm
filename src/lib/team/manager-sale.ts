// A sale recorded by the Owner or Manager for an agent (T-TEAM D): the customer ordered after a No Answer and the agent
// can no longer record it. The sale is credited to the original agent; "recorded by" and a required note keep it honest.
// Pure rules; the database work is in src/lib/actions/team-sales.ts.

export const MIN_SALE_NOTE_LENGTH = 5;
export const DUPLICATE_SALE_WINDOW_MS = 2 * 60_000;

// Who gets the credit by default: the last agent who called this customer, else the agent of their most recent
// assignment, else the customer's assigned agent. The manager may pick someone else.
export function defaultCreditedAgent(c: { lastCallAgentId?: string | null; lastAssignmentAgentId?: string | null; assignedAgentId?: string | null }): string | null {
  return c.lastCallAgentId ?? c.lastAssignmentAgentId ?? c.assignedAgentId ?? null;
}

export function checkSaleNote(note: string | null | undefined): { ok: true; note: string } | { ok: false; error: string } {
  const trimmed = (note ?? "").trim();
  if (trimmed.length < MIN_SALE_NOTE_LENGTH) return { ok: false, error: `Write a note saying why you are recording this sale (at least ${MIN_SALE_NOTE_LENGTH} characters).` };
  return { ok: true, note: trimmed };
}

export type RecentSale = { customerId: string; agentId: string; amount: number; at: Date };

// The same sale pressed twice (a double click, a slow page): same customer, same agent, same total, within two minutes.
export function isDuplicateSale(recent: readonly RecentSale[], next: { customerId: string; agentId: string; amount: number }, now: Date): boolean {
  return recent.some(
    (r) => r.customerId === next.customerId && r.agentId === next.agentId && Math.abs(r.amount - next.amount) < 0.005 && now.getTime() - r.at.getTime() < DUPLICATE_SALE_WINDOW_MS
  );
}
