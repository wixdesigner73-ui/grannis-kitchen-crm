// The agent's call list (requirements 7B). Pure: which customer comes first, and which one is "next".
// Groups from the top: callbacks due now, carried forward, the rest of today. A customer the agent skipped today goes to
// the bottom, in the order they were skipped, so they do not come straight back to the top.

export type QueueGroup = "CALLBACK" | "CARRIED" | "TODAY";

export type QueueRow = {
  customerId: string;
  group: QueueGroup;
  priority: number; // the customer's priority score (higher first); no score counts as 0
  skippedAt: Date | null; // set only when the agent skipped this customer TODAY
};

const RANK: Record<QueueGroup, number> = { CALLBACK: 0, CARRIED: 1, TODAY: 2 };

// A customer can be in two groups (a callback and a carried-forward number): the higher group wins and the other is dropped.
export function dedupeQueue<T extends QueueRow>(rows: readonly T[]): T[] {
  const best = new Map<string, T>();
  for (const row of rows) {
    const have = best.get(row.customerId);
    if (!have) {
      best.set(row.customerId, row);
    } else {
      const winner = RANK[row.group] < RANK[have.group] ? row : have;
      const skippedAt = have.skippedAt ?? row.skippedAt;
      best.set(row.customerId, winner.skippedAt === skippedAt ? winner : { ...winner, skippedAt });
    }
  }
  return [...best.values()];
}

export function orderQueue<T extends QueueRow>(rows: readonly T[]): T[] {
  return dedupeQueue(rows).sort((a, b) => {
    const as = a.skippedAt ? 1 : 0;
    const bs = b.skippedAt ? 1 : 0;
    if (as !== bs) return as - bs;
    if (a.skippedAt && b.skippedAt && a.skippedAt.getTime() !== b.skippedAt.getTime()) return a.skippedAt.getTime() - b.skippedAt.getTime();
    if (RANK[a.group] !== RANK[b.group]) return RANK[a.group] - RANK[b.group];
    if (a.priority !== b.priority) return b.priority - a.priority;
    return a.customerId < b.customerId ? -1 : 1;
  });
}

// The first customer from the TOP of the list who has not been handled, wherever the agent had clicked.
// `exclude` is the customer just skipped: they never come straight back.
export function nextUnhandled<T extends { customerId: string }>(rows: readonly T[], handled: ReadonlySet<string>, exclude?: string): T | null {
  return rows.find((r) => !handled.has(r.customerId) && r.customerId !== exclude) ?? null;
}

// Skip for now, on the screen: the row moves to the end of the list (the server records skippedAt so a reload agrees).
export function moveToEnd<T extends { customerId: string }>(rows: readonly T[], customerId: string): T[] {
  const row = rows.find((r) => r.customerId === customerId);
  return row ? [...rows.filter((r) => r !== row), row] : [...rows];
}
