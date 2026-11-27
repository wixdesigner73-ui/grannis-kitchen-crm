import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { RunAssignmentButton, TopUpButton } from "@/components/assignment-controls";
import { AssignmentBanner } from "@/components/assignment-banner";
import { ToggleAgentDutyButton } from "@/components/toggle-agent-duty-button";
import { requirePermission } from "@/lib/dal";
import { can } from "@/lib/permissions";
import { getSetting, isSwitchOn } from "@/lib/settings/store";
import { isValidDateKey, todayDateKey } from "@/lib/time";
import { bannerFor, dailyTable } from "@/lib/assign/db";
import { carryHash, previewCarry } from "@/lib/team/carry-db";
import { CARRY_REASON_LABELS } from "@/lib/team/carry-forward";
import { TurnOffCarryForward, TurnOnCarryForward } from "@/components/carry-forward-controls";

type Query = { notice?: string; n?: string; day?: string };

// Daily Assignments (Owner and Manager): per agent what was assigned (new + carried), what was called, what is still to call and
// what was completed, for today or any past day. The numbers come from the same shared function as Team Analytics and the
// agent's own header (src/lib/team/agent-day-db.ts), so they always agree.
export default async function AssignmentsPage({ searchParams }: { searchParams: Promise<Query> }) {
  const session = await requirePermission("assignments.view");
  const query = await searchParams;
  const role = session.user.effectiveRole;
  const today = todayDateKey();
  const day = query.day && isValidDateKey(query.day) && query.day <= today ? query.day : today;
  const isToday = day === today;
  const returnedNow = Math.max(0, Math.min(Number.parseInt(query.n ?? "0", 10) || 0, 1_000_000));
  const notice =
    query.notice === "carry-on" ? `Carry forward is on. ${returnedNow} numbers went back to the pool and will be handed out again by the next daily run.` : query.notice === "carry-off" ? "Carry forward is off again." : null;

  const rows = await dailyTable(prisma, day);
  const banner = isToday ? await bannerFor(prisma, new Date()) : null;
  const carryOn = await isSwitchOn("CARRY_FORWARD_MODE", prisma);
  const carryLimit = await getSetting("CARRY_FORWARD_MAX_WORKING_DAYS", prisma);
  const carryPreview = await previewCarry(prisma, new Date());
  const canSwitch = can(role, "switches.manage");
  const canRun = can(role, "assignments.run");
  const canDuty = can(role, "agents.duty");
  const totals = rows.reduce((t, r) => ({ assigned: t.assigned + r.assigned, used: t.used + r.used, remaining: t.remaining + r.remaining, completed: t.completed + r.completed }), { assigned: 0, used: 0, remaining: 0, completed: 0 });
  const cell = "px-3 py-2 text-right tabular-nums";

  return (
    <div className="space-y-8">
      {notice && (
        <p role="status" className="rounded-lg border border-green-300 dark:border-green-700 bg-green-50 dark:bg-green-900/20 px-4 py-2 text-sm text-green-900 dark:text-green-200">
          {notice}
        </p>
      )}
      {banner && <AssignmentBanner banner={banner} />}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900 dark:text-slate-100">Daily Assignments</h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
            {day}{isToday ? " (today)" : ""} · {totals.assigned} numbers assigned, {totals.used} called, {totals.remaining} still to call
          </p>
          <form className="mt-3 flex items-end gap-2" action="/admin/assignments">
            <div>
              <label htmlFor="day" className="block text-xs font-medium text-slate-600 dark:text-slate-300">Day</label>
              <input id="day" type="date" name="day" defaultValue={day} max={today} className="mt-1 rounded-md border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-700 px-3 py-2 text-sm text-slate-900 dark:text-slate-100" />
            </div>
            <button type="submit" className="rounded-md border border-slate-300 dark:border-slate-600 px-3 py-2 text-sm hover:bg-slate-50 dark:hover:bg-slate-700">Show</button>
            {!isToday && <Link href="/admin/assignments" className="text-sm text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100">Today</Link>}
          </form>
        </div>
        <div className="flex flex-col items-end gap-2">
          {canRun && isToday && <RunAssignmentButton />}
          <div className="flex gap-3 text-sm">
            <Link href="/admin/assignments/manual" className="text-slate-700 dark:text-slate-200 underline">Assign by hand</Link>
            <Link href="/admin/assignments/record" className="text-slate-700 dark:text-slate-200 underline">Assigned numbers record</Link>
            {can(session.user.effectiveRole, "calendar.edit") && <Link href="/admin/assignments/holidays" className="text-slate-700 dark:text-slate-200 underline">Agent holidays</Link>}
          </div>
        </div>
      </div>

      <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 shadow-sm">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300">
            <tr>
              <th className="px-3 py-2 font-medium">Agent</th>
              <th className="px-3 py-2 font-medium text-right">Assigned <span className="font-normal text-xs">(new + carried)</span></th>
              <th className="px-3 py-2 font-medium text-right">Used <span className="font-normal text-xs">(called)</span></th>
              <th className="px-3 py-2 font-medium text-right">Remaining</th>
              <th className="px-3 py-2 font-medium text-right">Completed</th>
              <th className="px-3 py-2 font-medium">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
            {rows.map((r) => (
              <tr key={r.agentId} className={r.active ? "" : "opacity-70"}>
                <td className="px-3 py-2">
                  <Link href={`/admin/agents/${r.agentId}`} className="font-medium text-slate-900 dark:text-slate-100 hover:underline">{r.name}</Link>
                  <span className={`ml-2 rounded-full px-2 py-0.5 text-[11px] font-medium ${!r.active ? "bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-400" : r.onDuty ? "bg-green-100 text-green-700 dark:bg-green-950 dark:text-green-400" : "bg-slate-100 text-slate-500 dark:bg-slate-700 dark:text-slate-400"}`}>
                    {!r.active ? "Deactivated" : r.onDuty ? "On duty" : "Off duty"}
                  </span>
                </td>
                <td className={cell}>{r.assigned} <span className="text-xs text-slate-500 dark:text-slate-400">({r.newToday} new + {r.carried} carried)</span></td>
                <td className={cell}>{r.used} / {r.assigned}</td>
                <td className={cell}>{r.remaining}</td>
                <td className={cell}>{r.completed}</td>
                <td className="px-3 py-2">
                  <div className="flex flex-wrap items-center gap-3">
                    {isToday && r.active && canRun && <TopUpButton agentId={r.agentId} agentName={r.name} />}
                    {isToday && r.active && canDuty && <ToggleAgentDutyButton agentId={r.agentId} onDuty={r.onDuty} />}
                  </div>
                </td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr><td colSpan={6} className="px-3 py-8 text-center text-slate-600 dark:text-slate-300">No agents to show.</td></tr>
            )}
          </tbody>
          {rows.length > 0 && (
            <tfoot className="border-t border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-medium text-slate-900 dark:text-slate-100">
              <tr><td className="px-3 py-2">All agents</td><td className={cell}>{totals.assigned}</td><td className={cell}>{totals.used}</td><td className={cell}>{totals.remaining}</td><td className={cell}>{totals.completed}</td><td /></tr>
            </tfoot>
          )}
        </table>
      </div>
      <p className="max-w-3xl text-xs text-slate-500 dark:text-slate-400">
        Assigned and Used use the same count as Team Analytics and the agent&apos;s own page. Remaining is what is still open now (today), or assigned minus called (a past day). Completed is the numbers closed by a call that day.
        {!isToday && " For a past day, numbers that went back to the pool afterwards are no longer counted as assigned."}
      </p>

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
    </div>
  );
}
