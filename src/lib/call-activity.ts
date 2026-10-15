import { prisma } from "@/lib/prisma";

export type DateRangeKey = "today" | "yesterday" | "7d" | "custom";

function startOfDayUTC(d: Date): Date {
  return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
}

// Shared by the call-activity browser and every dashboard card that links
// into it, so "today" always means the same thing everywhere.
export function resolveDateRange(
  range: DateRangeKey,
  from?: string,
  to?: string
): { start: Date; end: Date } {
  const todayStart = startOfDayUTC(new Date());
  const tomorrowStart = new Date(todayStart.getTime() + 86_400_000);

  if (range === "yesterday") {
    return { start: new Date(todayStart.getTime() - 86_400_000), end: todayStart };
  }
  if (range === "7d") {
    return { start: new Date(todayStart.getTime() - 6 * 86_400_000), end: tomorrowStart };
  }
  if (range === "custom") {
    const parsedFrom = from ? startOfDayUTC(new Date(from)) : todayStart;
    const parsedTo = to ? new Date(startOfDayUTC(new Date(to)).getTime() + 86_400_000) : tomorrowStart;
    if (Number.isNaN(parsedFrom.getTime()) || Number.isNaN(parsedTo.getTime()) || parsedTo <= parsedFrom) {
      return { start: todayStart, end: tomorrowStart };
    }
    return { start: parsedFrom, end: parsedTo };
  }
  return { start: todayStart, end: tomorrowStart };
}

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
      },
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * CALL_ACTIVITY_PAGE_SIZE,
      take: CALL_ACTIVITY_PAGE_SIZE,
    }),
  ]);

  return { total, rows, page, start, end };
}
