import { prisma } from "@/lib/prisma";
import { LEAD_CATEGORY_LABELS, assignmentDayWindow } from "@/lib/assignment";
import { RunAssignmentButton, ReassignForm, UnassignButton, BulkAssignForm } from "@/components/assignment-controls";
import { requirePermission } from "@/lib/dal";
import { can } from "@/lib/permissions";
import { getSetting, isSwitchOn } from "@/lib/settings/store";
import { todayDateKey } from "@/lib/time";
import { usedOfAssignedByAgent } from "@/lib/team/agent-day-db";
import { formatUsed } from "@/lib/team/agent-day";
import { carryHash, previewCarry } from "@/lib/team/carry-db";
import { CARRY_REASON_LABELS } from "@/lib/team/carry-forward";
import { TurnOffCarryForward, TurnOnCarryForward } from "@/components/carry-forward-controls";

export default async function AssignmentsPage({ searchParams }: { searchParams: Promise<{ notice?: string; n?: string }> }) {
  const session = await requirePermission("legacyAdmin.area"); // Owner only until T4b
  const query = await searchParams;
  const returnedNow = Math.max(0, Math.min(Number.parseInt(query.n ?? "0", 10) || 0, 1_000_000));
  const notice =
    query.notice === "carry-on" ? `Carry forward is on. ${returnedNow} numbers went back to the pool and will be handed out again by the next daily run.` : query.notice === "carry-off" ? "Carry forward is off again." : null;
  // Same reasoning as the assignment engine: nextContactDate is a full
  // timestamp, so "due by today" must mean "before tomorrow", not "at or
  // before midnight today" — otherwise same-day imports never show up.
  // All of it in Karachi business time (src/lib/time.ts).
  const { assignDate, eligibilityCutoff, recentOrderCutoff } = assignmentDayWindow(new Date(), await getSetting("RECENT_ORDER_DAYS", prisma));

  const [agents, assignments, unassignedEligible] = await Promise.all([
    prisma.user.findMany({ where: { role: "AGENT", agentStatus: "ACTIVE" }, orderBy: { name: "asc" } }),
    prisma.dailyAssignment.findMany({
      where: { assignDate, status: { in: ["PENDING", "COMPLETED"] } },
      include: { customer: true, agent: true },
      orderBy: [{ agent: { name: "asc" } }, { leadCategory: "asc" }],
    }),
    prisma.customer.findMany({
      where: {
        blacklisted: false,
        callingEligible: true,
        nextContactDate: { lt: eligibilityCutoff },
        dailyAssignments: { none: { status: "PENDING" } },
        OR: [{ lastOrderDate: null }, { lastOrderDate: { lt: recentOrderCutoff } }],
      },
      orderBy: { priorityScore: "desc" },
      take: 50,
      select: { id: true, name: true, phone: true },
    }),
  ]);

  const byAgent = new Map<string, typeof assignments>();
  for (const a of assignments) {
    if (!byAgent.has(a.agentId)) byAgent.set(a.agentId, []);
    byAgent.get(a.agentId)!.push(a);
  }

  // "Used of assigned" (numbers each agent had today, new and carried, that they called today) and the carry-forward panel.
  const usedByAgent = await usedOfAssignedByAgent(prisma, agents.map((a) => a.id), todayDateKey());
  const carryOn = await isSwitchOn("CARRY_FORWARD_MODE", prisma);
  const carryLimit = await getSetting("CARRY_FORWARD_MAX_WORKING_DAYS", prisma);
  const carryPreview = await previewCarry(prisma, new Date());
  const canSwitch = can(session.user.effectiveRole, "switches.manage");

  return (
    <div className="space-y-8">
      {notice && (
        <p role="status" className="rounded-lg border border-green-300 dark:border-green-700 bg-green-50 dark:bg-green-900/20 px-4 py-2 text-sm text-green-900 dark:text-green-200">
          {notice}
        </p>
      )}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900 dark:text-slate-100">Daily Assignments</h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
            {assignDate.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" })} ·{" "}
            {assignments.length} leads assigned across {agents.length} active agents
          </p>
        </div>
        <RunAssignmentButton />
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {agents.map((agent) => {
          const list = byAgent.get(agent.id) ?? [];
          const day = usedByAgent.get(agent.id) ?? { assigned: 0, used: 0 };
          return (
            <div key={agent.id} className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-4 shadow-sm">
              <div className="flex items-center justify-between">
                <p className="text-sm font-medium text-slate-900 dark:text-slate-100">{agent.name}</p>
                <span
                  className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                    agent.onDuty
                      ? "bg-green-100 text-green-700 dark:bg-green-950 dark:text-green-400"
                      : "bg-slate-100 text-slate-500 dark:bg-slate-700 dark:text-slate-400"
                  }`}
                >
                  {agent.onDuty ? "On Duty" : "Off Duty"}
                </span>
              </div>
              <p className="mt-1 text-2xl font-semibold text-slate-900 dark:text-slate-100">{formatUsed(day)}</p>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                used / assigned today · {list.length} new, {Math.max(0, day.assigned - list.length)} carried or closed earlier
              </p>
            </div>
          );
        })}
      </div>

      <section className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-5 shadow-sm space-y-3" aria-label="Carry forward">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Carry forward · {carryOn ? "ON" : "OFF"}</h2>
        <p className="max-w-3xl text-sm text-slate-600 dark:text-slate-300">
          Numbers an agent did not call stay with them on top of the next day&apos;s new numbers. With carry forward ON, a number is carried for at most {carryLimit} working days (the limit is in Business settings), and every
          morning run checks each carried number again: if the customer ordered, was blacklisted or is on the Stop list, is paused, or has a callback set for a later day, the number goes back to the pool. Nothing is deleted, and the customer keeps their owner.
        </p>
        <p className="text-sm text-slate-900 dark:text-slate-100">
          {carryOn ? "Right now" : "If you turn it on now"}: {carryPreview.total} carried numbers, {carryPreview.kept} stay, {carryPreview.returned} go back to the pool
          {carryPreview.returned > 0 && (
            <>
              {" "}
              ({carryPreview.byReason.CARRY_LIMIT} {CARRY_REASON_LABELS.CARRY_LIMIT.toLowerCase()}, {carryPreview.byReason.NO_LONGER_ELIGIBLE} {CARRY_REASON_LABELS.NO_LONGER_ELIGIBLE.toLowerCase()}, {carryPreview.byReason.AGENT_DEACTIVATED} from deactivated agents)
            </>
          )}
          .
        </p>
        {canSwitch && (carryOn ? <TurnOffCarryForward /> : <TurnOnCarryForward previewHash={carryHash(carryPreview)} returned={carryPreview.returned} />)}
      </section>

      <div>
        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Today&apos;s assignments</h2>
        <div className="mt-3 overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 shadow-sm">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300">
              <tr>
                <th className="px-4 py-2 font-medium">Customer</th>
                <th className="px-4 py-2 font-medium">Category</th>
                <th className="px-4 py-2 font-medium">Status</th>
                <th className="px-4 py-2 font-medium">Agent</th>
                <th className="px-4 py-2 font-medium">Actions</th>
              </tr>
            </thead>
            <tbody>
              {assignments.map((a) => (
                <tr key={a.id} className="border-b border-slate-100 dark:border-slate-800 last:border-0">
                  <td className="px-4 py-2 text-slate-900 dark:text-slate-100">{a.customer.name}</td>
                  <td className="px-4 py-2 text-slate-600 dark:text-slate-300">{LEAD_CATEGORY_LABELS[a.leadCategory] ?? a.leadCategory}</td>
                  <td className="px-4 py-2 text-slate-600 dark:text-slate-300">{a.status}</td>
                  <td className="px-4 py-2">
                    <ReassignForm customerId={a.customerId} agents={agents} currentAgentId={a.agentId} />
                  </td>
                  <td className="px-4 py-2">
                    <UnassignButton customerId={a.customerId} />
                  </td>
                </tr>
              ))}
              {assignments.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-slate-600 dark:text-slate-300">
                    No assignments yet today. Run the daily assignment above.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div>
        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Bulk assign</h2>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
          Eligible customers not yet in today&apos;s queue (top 50 by priority).
        </p>
        <div className="mt-3">
          <BulkAssignForm agents={agents} candidates={unassignedEligible} />
        </div>
      </div>
    </div>
  );
}
