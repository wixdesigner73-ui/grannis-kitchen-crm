import { prisma } from "@/lib/prisma";
import { dbDateToDateKey, karachiDayRange, todayDbDate } from "@/lib/time";
import { NO_ANSWER_KEYS } from "@/lib/team/dispositions";
import { usedOfAssignedByAgent } from "@/lib/team/agent-day-db";

// Calls the agent really made: a sale a manager recorded for an agent (recordedById set) is not an attempt. Power Off
// counts as no answer. Both are T-TEAM; with neither in use the numbers are exactly what they were.
const ownCalls = { recordedById: null } as const;

// `date` is a @db.Date value (UTC midnight of a Karachi calendar day), used as is
// for the assignDate column. Columns that hold real moments (createdAt, dueDate)
// are compared with the exact Karachi day range instead.
export async function getDailyKpis(date: Date = todayDbDate()) {
  const { start: dayStart, end: dayEnd } = karachiDayRange(dbDateToDateKey(date));

  const [assigned, attempted, connected, noAnswer, callLogsWithOrders, callbacksDue, callbacksOverdue] = await Promise.all([
    prisma.dailyAssignment.count({ where: { assignDate: date } }),
    prisma.callLog.count({ where: { ...ownCalls, createdAt: { gte: dayStart, lt: dayEnd } } }),
    prisma.callLog.count({ where: { ...ownCalls, createdAt: { gte: dayStart, lt: dayEnd }, outcomeKey: { notIn: [...NO_ANSWER_KEYS] } } }),
    prisma.callLog.count({ where: { ...ownCalls, createdAt: { gte: dayStart, lt: dayEnd }, outcomeKey: { in: [...NO_ANSWER_KEYS] } } }),
    prisma.callLog.findMany({
      where: { createdAt: { gte: dayStart, lt: dayEnd }, resultingOrder: { is: { voidedAt: null } } },
      select: { recordedById: true, resultingOrder: { select: { totalAmount: true } } },
    }),
    prisma.callback.count({ where: { completed: false, dueDate: { gte: dayStart, lt: dayEnd } } }),
    prisma.callback.count({ where: { completed: false, dueDate: { lt: dayStart } } }),
  ]);

  const orders = callLogsWithOrders.length;
  const revenue = callLogsWithOrders.reduce((sum, c) => sum + Number(c.resultingOrder?.totalAmount ?? 0), 0);
  // conversion is about the agent's own calls: a sale a manager recorded for them is revenue and an order, but not a call
  const ownOrders = callLogsWithOrders.filter((c) => c.recordedById === null).length;
  const conversionRate = attempted > 0 ? Math.round((ownOrders / attempted) * 1000) / 10 : 0;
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

  // Assigned and Used come from the same shared function as the dashboard and the agent's own page:
  // assigned = the numbers the agent had that day (new and carried forward), used = those they called.
  const dayUsed = await usedOfAssignedByAgent(prisma, agents.map((a) => a.id), dbDateToDateKey(date));

  // One agent at a time, not Promise.all(agents.map(...)) — that would fan
  // out 4 queries per agent all at once, which multiplies past the local
  // dev database's connection_limit=10 with more than two or three agents.
  const results = [];
  for (const agent of agents) {
    const [attempted, connected, callLogsWithOrders] = await Promise.all([
      prisma.callLog.count({ where: { ...ownCalls, agentId: agent.id, createdAt: { gte: dayStart, lt: dayEnd } } }),
      prisma.callLog.count({
        where: { ...ownCalls, agentId: agent.id, createdAt: { gte: dayStart, lt: dayEnd }, outcomeKey: { notIn: [...NO_ANSWER_KEYS] } },
      }),
      prisma.callLog.findMany({
        where: { agentId: agent.id, createdAt: { gte: dayStart, lt: dayEnd }, resultingOrder: { is: { voidedAt: null } } },
        select: { recordedById: true, resultingOrder: { select: { totalAmount: true } } },
      }),
    ]);

    const orders = callLogsWithOrders.length;
    const revenue = callLogsWithOrders.reduce((sum, c) => sum + Number(c.resultingOrder?.totalAmount ?? 0), 0);
    const ownOrders = callLogsWithOrders.filter((c) => c.recordedById === null).length;
    const conversionRate = attempted > 0 ? Math.round((ownOrders / attempted) * 1000) / 10 : 0;
    const averageOrderValue = orders > 0 ? revenue / orders : 0;
    const averageCallsPerOrder = ownOrders > 0 ? Math.round((attempted / ownOrders) * 10) / 10 : null;

    results.push({
      agent,
      assigned: dayUsed.get(agent.id)?.assigned ?? 0,
      used: dayUsed.get(agent.id)?.used ?? 0,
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
