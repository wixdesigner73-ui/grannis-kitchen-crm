// "Used of assigned" for one agent on one day (T-TEAM B1, shown like 90 / 100).
//   assigned = the numbers the agent had to work that day: everything still open for them (new and carried forward)
//              plus what they and others closed that day
//   used     = those assigned numbers that THIS agent called that day (a call made by someone else does not count)
// Pure: the database side (src/lib/team/agent-day-db.ts) only collects the two lists.

export type DayAssignment = { customerId: string };

export type UsedOfAssigned = { assigned: number; used: number };

export function usedOfAssigned(assigned: readonly DayAssignment[], calledByAgent: ReadonlySet<string>): UsedOfAssigned {
  const customers = new Set(assigned.map((a) => a.customerId));
  let used = 0;
  for (const id of customers) if (calledByAgent.has(id)) used += 1;
  return { assigned: customers.size, used };
}

export const formatUsed = (n: UsedOfAssigned) => `${n.used} / ${n.assigned}`;
