// Claimed revenue (T-TEAM A): sales the agents recorded in the CRM with the "Ordered" outcome (and sales a manager recorded
// for an agent). "Claimed" means not yet confirmed by etaps or delivery. Pure grouping; the queries are in
// src/lib/team/sales-db.ts.

export type SaleLine = { agentId: string; amount: number };

export type AgentRevenue = { agentId: string; orders: number; revenue: number };

export function totalClaimed(sales: readonly SaleLine[]): { orders: number; revenue: number } {
  return { orders: sales.length, revenue: sales.reduce((sum, s) => sum + s.amount, 0) };
}

// Highest revenue first; agents with the same revenue keep the order they were first seen in (stable).
export function revenueByAgent(sales: readonly SaleLine[]): AgentRevenue[] {
  const map = new Map<string, AgentRevenue>();
  for (const s of sales) {
    const row = map.get(s.agentId) ?? { agentId: s.agentId, orders: 0, revenue: 0 };
    row.orders += 1;
    row.revenue += s.amount;
    map.set(s.agentId, row);
  }
  return [...map.values()].sort((a, b) => b.revenue - a.revenue);
}

export type SaleItem = { name: string; quantity: number };

// "Desi Ghee 1kg x2, Honey 500g". An order with no items (an old import) shows the dash.
export function formatItems(items: readonly SaleItem[]): string {
  if (items.length === 0) return "-";
  return items.map((i) => (i.quantity === 1 ? i.name : `${i.name} x${i.quantity}`)).join(", ");
}
