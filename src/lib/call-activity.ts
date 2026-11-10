import { prisma } from "@/lib/prisma";
import { resolveDateRange, type DateRangeKey } from "@/lib/date-range";

// The date-range logic lives in src/lib/date-range.ts (pure, tested, Karachi
// business time); re-exported here so existing imports keep working.
export { resolveDateRange };
export type { DateRangeKey };

export const CALL_ACTIVITY_PAGE_SIZE = 50;

export async function getCallActivity({
  range,
  from,
  to,
  agentId,
  outcome,
  page = 1,
}: {
  range: DateRangeKey;
  from?: string;
  to?: string;
  agentId?: string;
  outcome?: string;
  page?: number;
}) {
  const { start, end } = resolveDateRange(range, from, to);

  const where = {
    createdAt: { gte: start, lt: end },
    ...(agentId ? { agentId } : {}),
    ...(outcome ? { outcomeKey: outcome } : {}),
  };

  const [total, rows] = await Promise.all([
    prisma.callLog.count({ where }),
    prisma.callLog.findMany({
      where,
      include: {
        customer: { select: { id: true, name: true, phone: true } },
        agent: { select: { id: true, name: true } },
        recordedBy: { select: { name: true } },
        correctedBy: { select: { name: true } },
        resultingOrder: { select: { totalAmount: true, voidedAt: true } },
      },
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * CALL_ACTIVITY_PAGE_SIZE,
      take: CALL_ACTIVITY_PAGE_SIZE,
    }),
  ]);

  return { total, rows, page, start, end };
}
