import { prisma } from "@/lib/prisma";
import { dbDateToDateKey, karachiDayRange, todayDbDate } from "@/lib/time";

// `date` is a @db.Date value (UTC midnight of a Karachi calendar day), used as is
// for the assignDate column. Columns that hold real moments (createdAt, dueDate)
// are compared with the exact Karachi day range instead.
export async function getDailyKpis(date: Date = todayDbDate()) {
  const { start: dayStart, end: dayEnd } = karachiDayRange(dbDateToDateKey(date));

  const [assigned, attempted, connected, noAnswer, callLogsWithOrders, callbacksDue, callbacksOverdue] = await Promise.all([
    prisma.dailyAssignment.count({ where: { assignDate: date } }),
    prisma.callLog.count({ where: { createdAt: { gte: dayStart, lt: dayEnd } } }),
    prisma.callLog.count({ where: { createdAt: { gte: dayStart, lt: dayEnd }, outcomeKey: { not: "NO_ANSWER" } } }),
    prisma.callLog.count({ where: { createdAt: { gte: dayStart, lt: dayEnd }, outcomeKey: "NO_ANSWER" } }),
    prisma.callLog.findMany({
      where: { createdAt: { gte: dayStart, lt: dayEnd }, resultingOrderId: { not: null } },
      select: { resultingOrder: { select: { totalAmount: true } } },
    }),
    prisma.callback.count({ where: { completed: false, dueDate: { gte: dayStart, lt: dayEnd } } }),
    prisma.callback.count({ where: { completed: false, dueDate: { lt: dayStart } } }),
  ]);

  const orders = callLogsWithOrders.length;
  const revenue = callLogsWithOrders.reduce((sum, c) => sum + Number(c.resultingOrder?.totalAmount ?? 0), 0);
  const conversionRate = attempted > 0 ? Math.round((orders / attempted) * 1000) / 10 : 0;
  const averageOrderValue = orders > 0 ? revenue / orders : 0;

  return { assigned, attempted, connected, noAnswer, orders, revenue, conversionRate, averageOrderValue, callbacksDue, callbacksOverdue };
}

const SEGMENTS = ["VIP / Premium", "Loyal", "Regular", "Developing", "New Customer", "Dormant", "Lost", "At Risk"];

export async function getCustomerHealth() {
  const [grouped, blacklisted, active] = await Promise.all([
    prisma.customer.groupBy({ by: ["segment"], _count: { _all: true } }),
    prisma.customer.count({ where: { blacklisted: true } }),
    prisma.customer.count({ where: { blacklisted: false } }),
  ]);

  const countBySegment = new Map(grouped.map((g) => [g.segment, g._count._all]));

  return {
    active,
    blacklisted,
    segments: SEGMENTS.map((segment) => ({ segment, count: countBySegment.get(segment) ?? 0 })),
  };
}

export async function getAgentPerformance(date: Date = todayDbDate()) {
  const { start: dayStart, end: dayEnd } = karachiDayRange(dbDateToDateKey(date));

  const agents = await prisma.user.findMany({
    where: { role: "AGENT" },
    orderBy: { name: "asc" },
  });

  // One agent at a time, not Promise.all(agents.map(...)) — that would fan
  // out 4 queries per agent all at once, which multiplies past the local
  // dev database's connection_limit=10 with more than two or three agents.
  const results = [];
  for (const agent of agents) {
    const [assignedToday, attempted, connected, callLogsWithOrders] = await Promise.all([
      prisma.dailyAssignment.count({ where: { agentId: agent.id, assignDate: date } }),
      prisma.callLog.count({ where: { agentId: agent.id, createdAt: { gte: dayStart, lt: dayEnd } } }),
      prisma.callLog.count({
        where: { agentId: agent.id, createdAt: { gte: dayStart, lt: dayEnd }, outcomeKey: { not: "NO_ANSWER" } },
      }),
      prisma.callLog.findMany({
        where: { agentId: agent.id, createdAt: { gte: dayStart, lt: dayEnd }, resultingOrderId: { not: null } },
        select: { resultingOrder: { select: { totalAmount: true } } },
      }),
    ]);

    const orders = callLogsWithOrders.length;
    const revenue = callLogsWithOrders.reduce((sum, c) => sum + Number(c.resultingOrder?.totalAmount ?? 0), 0);
    const conversionRate = attempted > 0 ? Math.round((orders / attempted) * 1000) / 10 : 0;
    const averageOrderValue = orders > 0 ? revenue / orders : 0;
    const averageCallsPerOrder = orders > 0 ? Math.round((attempted / orders) * 10) / 10 : null;

    results.push({
      agent,
      assignedToday,
      attempted,
      connected,
      orders,
      revenue,
      conversionRate,
      averageOrderValue,
      averageCallsPerOrder,
    });
  }
  return results;
}
