// Claimed sales for the dashboard (T-TEAM A): every "Ordered" call an agent logged in the CRM, plus sales a manager recorded
// for an agent, in a period. The date is the day the sale was recorded (Karachi time). "Claimed" = not yet confirmed by etaps
// or delivery. Grouping is in src/lib/team/revenue.ts (pure).

import type { Prisma } from "@/generated/prisma/client";
import type { SaleItem, SaleLine } from "@/lib/team/revenue";

type Db = Prisma.TransactionClient;

export const SALES_PAGE_SIZE = 50;

export type Period = { start: Date; end: Date };

const inPeriod = (p: Period): Prisma.CallLogWhereInput => ({ outcomeKey: "ORDERED", resultingOrder: { is: { voidedAt: null } }, createdAt: { gte: p.start, lt: p.end } });

// One light row per sale: enough to total and to group by agent, whatever the volume.
export async function claimedSaleLines(db: Db, period: Period): Promise<SaleLine[]> {
  const rows = await db.callLog.findMany({ where: inPeriod(period), select: { agentId: true, resultingOrder: { select: { totalAmount: true } } } });
  return rows.map((r) => ({ agentId: r.agentId, amount: Number(r.resultingOrder?.totalAmount ?? 0) }));
}

export type ClaimedSale = {
  id: string;
  at: Date;
  agentId: string;
  agentName: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  amount: number;
  items: SaleItem[];
  recordedByName: string | null; // set when a manager recorded it for the agent
};

export async function claimedSalesPage(db: Db, period: Period, page: number): Promise<{ total: number; rows: ClaimedSale[] }> {
  const where = inPeriod(period);
  const [total, rows] = await Promise.all([
    db.callLog.count({ where }),
    db.callLog.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (Math.max(1, page) - 1) * SALES_PAGE_SIZE,
      take: SALES_PAGE_SIZE,
      select: {
        id: true,
        createdAt: true,
        agent: { select: { id: true, name: true } },
        recordedBy: { select: { name: true } },
        customer: { select: { id: true, name: true, phone: true } },
        resultingOrder: { select: { totalAmount: true, productsText: true, items: { select: { quantity: true, product: { select: { name: true } } } } } },
      },
    }),
  ]);
  return {
    total,
    rows: rows.map((r) => ({
      id: r.id,
      at: r.createdAt,
      agentId: r.agent.id,
      agentName: r.agent.name,
      customerId: r.customer.id,
      customerName: r.customer.name,
      customerPhone: r.customer.phone,
      amount: Number(r.resultingOrder?.totalAmount ?? 0),
      items: r.resultingOrder?.items.map((i) => ({ name: i.product.name, quantity: i.quantity })) ?? [],
      recordedByName: r.recordedBy?.name ?? null,
    })),
  };
}
