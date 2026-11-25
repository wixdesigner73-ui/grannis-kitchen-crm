import { Prisma } from "@/generated/prisma/client";
import { addCalendarDays, dateKeyToDbDate, karachiDateKey, startOfKarachiDay } from "@/lib/time";
import { SETTINGS } from "@/lib/settings/registry";
import { getSetting, isSwitchOn } from "@/lib/settings/store";
import { customersInTodaysFile } from "@/lib/whatsapp/db";

// These numbers are settings (src/lib/settings/registry.ts, ground rule 8). The
// constants below are only their defaults, kept under the old names.
export const DEFAULT_DAILY_LEAD_TARGET = SETTINGS.DAILY_LEAD_TARGET_PER_AGENT.default;

// A customer who ordered within the last 2 weeks doesn't need a call yet —
// they're not due for reorder follow-up, so they're excluded from the
// calling queue regardless of nextContactDate (which may be stale/unrelated,
// e.g. from a bulk import that doesn't know the customer's order recency).
// The window is the RECENT_ORDER_DAYS setting (default 14).
export const RECENT_ORDER_GRACE_DAYS = SETTINGS.RECENT_ORDER_DAYS.default;

export const DEFAULT_LEAD_MIX: Record<string, number> = SETTINGS.DAILY_LEAD_MIX_DEFAULTS.default;

export const LEAD_CATEGORY_LABELS: Record<string, string> = {
  REORDER_HIGH_VALUE: "Reorder / High Value",
  FOLLOW_UP: "Follow Up",
  NO_ANSWER: "No Answer",
  BUSY: "Busy",
  ALREADY_USING: "Already Using",
  WHATSAPP_DETAILS: "WhatsApp Details",
  WEBSITE_ORDER_OPPORTUNITY: "Website Order Opportunity",
  DORMANT_REACTIVATION: "Dormant / Reactivation",
  OTHER_ELIGIBLE: "Other eligible",
};

type EligibleCustomer = {
  id: string;
  segment: string | null;
  currentStatusKey: string;
  priorityScore: number | null;
  assignedAgentId: string | null;
};

// Maps a customer onto one of the spec §5 lead categories, used both to
// build the balanced daily mix and to label each assignment for reporting.
export function categorizeCustomer(customer: Pick<EligibleCustomer, "segment" | "currentStatusKey">): string {
  if (customer.segment === "Dormant" || customer.segment === "Lost") return "DORMANT_REACTIVATION";
  if (customer.currentStatusKey === "FOLLOW_UP") return "FOLLOW_UP";
  if (customer.currentStatusKey === "NO_ANSWER" || customer.currentStatusKey === "POWER_OFF") return "NO_ANSWER";
  if (customer.currentStatusKey === "BUSY" || customer.currentStatusKey === "CALL_DROPPED") return "BUSY";
  if (customer.currentStatusKey === "ALREADY_USING") return "ALREADY_USING";
  if (customer.currentStatusKey === "DETAILS_ON_WHATSAPP") return "WHATSAPP_DETAILS";
  if (customer.currentStatusKey === "ORDER_FROM_WEBSITE") return "WEBSITE_ORDER_OPPORTUNITY";
  // A previously-converted customer coming back due (spec §3's "Calculated
  // from reorder pattern") is exactly what the Reorder/High Value category
  // is for, regardless of their current value-tier segment.
  if (customer.currentStatusKey === "ORDERED") return "REORDER_HIGH_VALUE";
  if (customer.segment === "VIP / Premium" || customer.segment === "Loyal") return "REORDER_HIGH_VALUE";
  return "OTHER_ELIGIBLE";
}

// The day an assignment run belongs to, in Karachi business time (never the
// server's own time zone, see src/lib/time.ts):
//   assignDate        - the Karachi calendar day as a @db.Date value (UTC midnight)
//   eligibilityCutoff - the end of that Karachi day, as an exact moment
//   recentOrderCutoff - the start of the Karachi day `recentOrderDays` earlier
// (the RECENT_ORDER_DAYS setting; the default is used when no value is passed)
// Shared by the assignment engine and the admin assignments page.
export function assignmentDayWindow(now: Date = new Date(), recentOrderDays: number = RECENT_ORDER_GRACE_DAYS) {
  const dayKey = karachiDateKey(now);
  return {
    assignDate: dateKeyToDbDate(dayKey),
    eligibilityCutoff: startOfKarachiDay(addCalendarDays(dayKey, 1)),
    recentOrderCutoff: startOfKarachiDay(addCalendarDays(dayKey, -recentOrderDays)),
  };
}

export type AssignmentPlanEntry = { customerId: string; agentId: string; leadCategory: string };

// Pure planning function: given the eligible pool and active agents, decides
// who gets called by whom today. Ownership is preserved first (spec §7),
// then remaining slots are filled proportionally from the configured lead
// mix (spec §5/§6), round-robining across categories so one agent doesn't
// get a lopsided queue.
export function planDailyAssignments(
  eligible: EligibleCustomer[],
  agentIds: string[],
  dailyTarget: number,
  leadMix: Record<string, number>,
  // Per-agent remaining slots for today, e.g. when a run tops up an agent
  // who's already partway to target from an earlier run the same day.
  // Defaults to the full dailyTarget for every agent.
  targetsByAgent?: Map<string, number>
): AssignmentPlanEntry[] {
  const plan: AssignmentPlanEntry[] = [];
  if (agentIds.length === 0) return plan;

  const assignedCustomerIds = new Set<string>();
  const remainingSlots = new Map(agentIds.map((id) => [id, targetsByAgent?.get(id) ?? dailyTarget]));

  const sortedByPriority = [...eligible].sort((a, b) => (b.priorityScore ?? 0) - (a.priorityScore ?? 0));

  // 1. Preserve ownership: owned customers go back to their agent first.
  for (const agentId of agentIds) {
    const owned = sortedByPriority.filter((c) => c.assignedAgentId === agentId && !assignedCustomerIds.has(c.id));
    const slotsLeft = remainingSlots.get(agentId)!;
    for (const customer of owned.slice(0, slotsLeft)) {
      plan.push({ customerId: customer.id, agentId, leadCategory: categorizeCustomer(customer) });
      assignedCustomerIds.add(customer.id);
      remainingSlots.set(agentId, remainingSlots.get(agentId)! - 1);
    }
  }

  // 2. Fill the rest proportionally from the lead mix, scaled to dailyTarget.
  const mixTotal = Object.values(leadMix).reduce((sum, n) => sum + n, 0) || 1;
  const byCategory = new Map<string, EligibleCustomer[]>();
  for (const customer of sortedByPriority) {
    if (assignedCustomerIds.has(customer.id)) continue;
    const category = categorizeCustomer(customer);
    if (!byCategory.has(category)) byCategory.set(category, []);
    byCategory.get(category)!.push(customer);
  }

  for (const agentId of agentIds) {
    let slotsLeft = remainingSlots.get(agentId)!;
    if (slotsLeft <= 0) continue;

    for (const [category, ratio] of Object.entries(leadMix)) {
      if (slotsLeft <= 0) break;
      const quota = Math.round((ratio / mixTotal) * dailyTarget);
      const pool = byCategory.get(category) ?? [];
      let taken = 0;
      while (taken < quota && slotsLeft > 0 && pool.length > 0) {
        const customer = pool.shift()!;
        if (assignedCustomerIds.has(customer.id)) continue;
        plan.push({ customerId: customer.id, agentId, leadCategory: category });
        assignedCustomerIds.add(customer.id);
        slotsLeft -= 1;
        taken += 1;
      }
    }
    remainingSlots.set(agentId, slotsLeft);
  }

  // 3. Top up any agent still under target from whatever's left, regardless
  // of category, so inventory shortfalls in one category don't waste slots.
  const leftover = sortedByPriority.filter((c) => !assignedCustomerIds.has(c.id));
  for (const agentId of agentIds) {
    let slotsLeft = remainingSlots.get(agentId)!;
    while (slotsLeft > 0 && leftover.length > 0) {
      const customer = leftover.shift()!;
      plan.push({ customerId: customer.id, agentId, leadCategory: categorizeCustomer(customer) });
      assignedCustomerIds.add(customer.id);
      slotsLeft -= 1;
    }
    remainingSlots.set(agentId, slotsLeft);
  }

  return plan;
}

export type GenerateAssignmentsResult = { assigned: number; agentsUsed: number; date: string };

export async function generateDailyAssignments(
  prisma: Prisma.TransactionClient,
  date: Date = new Date(),
  // T-ASSIGN: a top-up for chosen agents only (the others are left as they are), and who pressed the button
  opts: { agentIds?: readonly string[]; actorId?: string | null } = {}
): Promise<GenerateAssignmentsResult> {
  // Eligibility cutoff is the *end* of today (Karachi), not the start —
  // nextContactDate is a full timestamp (e.g. "now" for a customer just
  // imported/CSV'd in today, or a specific time from the Follow Up picker),
  // not a bare date. Comparing against midnight-today would make anything due
  // later today invisible until tomorrow, which silently broke same-day
  // eligibility for bulk imports.
  const [dailyTarget, leadMix, recentOrderDays, agents] = await Promise.all([
    getSetting("DAILY_LEAD_TARGET_PER_AGENT", prisma),
    getSetting("DAILY_LEAD_MIX_DEFAULTS", prisma),
    getSetting("RECENT_ORDER_DAYS", prisma),
    // Off-duty agents keep their existing assigned leads but don't receive
    // new ones until the admin marks them back on duty.
    prisma.user.findMany({ where: { role: "AGENT", agentStatus: "ACTIVE", onDuty: true, ...(opts.agentIds ? { id: { in: [...opts.agentIds] } } : {}) }, select: { id: true } }),
  ]);
  const { assignDate, eligibilityCutoff, recentOrderCutoff } = assignmentDayWindow(date, recentOrderDays);
  const agentIds = agents.map((a) => a.id);

  // Running this more than once for the same day (e.g. admin clicks "Run
  // Assignment" twice) must top up each agent to the target, not stack a
  // whole fresh batch on top — count whatever they already have for today
  // (PENDING or COMPLETED both count toward the day's target) and only
  // fill the remaining slots.
  const alreadyToday = await prisma.dailyAssignment.groupBy({
    by: ["agentId"],
    where: { assignDate, agentId: { in: agentIds } },
    _count: true,
  });
  const alreadyByAgent = new Map(alreadyToday.map((a) => [a.agentId, a._count]));
  const targetsByAgent = new Map(agentIds.map((id) => [id, Math.max(0, dailyTarget - (alreadyByAgent.get(id) ?? 0))]));

  // Eligible: due, not blacklisted, calling-eligible, not already the
  // subject of an active (PENDING) assignment on any date, and not a recent
  // purchaser (see RECENT_ORDER_GRACE_DAYS above).
  // While the WhatsApp module is on, customers in today's WhatsApp file are not also given to an agent (one channel a day).
  const inTodaysFile = (await isSwitchOn("WHATSAPP_MODE", prisma)) ? await customersInTodaysFile(prisma, date) : [];
  const eligible = await prisma.customer.findMany({
    where: {
      ...(inTodaysFile.length > 0 ? { id: { notIn: inTodaysFile } } : {}),
      blacklisted: false,
      callingEligible: true,
      nextContactDate: { lt: eligibilityCutoff },
      dailyAssignments: { none: { status: "PENDING" } },
      OR: [{ lastOrderDate: null }, { lastOrderDate: { lt: recentOrderCutoff } }],
    },
    select: { id: true, segment: true, currentStatusKey: true, priorityScore: true, assignedAgentId: true },
  });

  const plan = planDailyAssignments(eligible, agentIds, dailyTarget, leadMix, targetsByAgent);
  if (plan.length === 0) {
    return { assigned: 0, agentsUsed: agentIds.length, date: assignDate.toISOString().slice(0, 10) };
  }

  await prisma.dailyAssignment.createMany({
    data: plan.map((p) => ({
      customerId: p.customerId,
      agentId: p.agentId,
      assignDate,
      leadCategory: p.leadCategory,
      status: "PENDING",
      source: "ENGINE",
      assignedById: opts.actorId ?? null,
    })),
  });

  // Establish/reinforce ownership for whoever just got assigned.
  for (const agentId of new Set(plan.map((p) => p.agentId))) {
    const customerIds = plan.filter((p) => p.agentId === agentId).map((p) => p.customerId);
    await prisma.customer.updateMany({
      where: { id: { in: customerIds }, assignedAgentId: null },
      data: { assignedAgentId: agentId },
    });
  }

  return {
    assigned: plan.length,
    agentsUsed: new Set(plan.map((p) => p.agentId)).size,
    date: assignDate.toISOString().slice(0, 10),
  };
}
