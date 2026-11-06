// Database side of "used of assigned" (src/lib/team/agent-day.ts): one query for the numbers an agent had that day,
// one for the calls they made, for any number of agents at once.

import type { Prisma } from "@/generated/prisma/client";
import { dateKeyToDbDate, karachiDayRange, type DateKey } from "@/lib/time";
import { usedOfAssigned, type UsedOfAssigned } from "@/lib/team/agent-day";

type Db = Prisma.TransactionClient;

export async function usedOfAssignedByAgent(db: Db, agentIds: readonly string[], day: DateKey): Promise<Map<string, UsedOfAssigned>> {
  const { start, end } = karachiDayRange(day);
  const [open, closedToday, calls] = await Promise.all([
    // still open on that day: dated that day or earlier (the carried-forward ones are the earlier ones)
    db.dailyAssignment.findMany({ where: { agentId: { in: [...agentIds] }, status: "PENDING", assignDate: { lte: dateKeyToDbDate(day) } }, select: { agentId: true, customerId: true } }),
    db.dailyAssignment.findMany({ where: { agentId: { in: [...agentIds] }, status: "COMPLETED", completedAt: { gte: start, lt: end } }, select: { agentId: true, customerId: true } }),
    // a sale recorded by a manager is not a call the agent made
    db.callLog.findMany({ where: { agentId: { in: [...agentIds] }, createdAt: { gte: start, lt: end }, recordedById: null }, select: { agentId: true, customerId: true } }),
  ]);
  const out = new Map<string, UsedOfAssigned>();
  for (const id of agentIds) {
    const assigned = [...open, ...closedToday].filter((a) => a.agentId === id);
    const called = new Set(calls.filter((c) => c.agentId === id).map((c) => c.customerId));
    out.set(id, usedOfAssigned(assigned, called));
  }
  return out;
}
