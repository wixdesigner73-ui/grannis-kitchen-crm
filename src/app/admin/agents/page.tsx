import Link from "next/link";
import { getAgentPerformance } from "@/lib/dashboard-metrics";
import { requirePermission } from "@/lib/dal";
import { ToggleAgentStatusButton } from "@/components/toggle-agent-status-button";
import { ToggleAgentDutyButton } from "@/components/toggle-agent-duty-button";
import { AddAgentForm, DeleteAgentButton, ResetPasswordButton } from "@/components/agent-management";

function formatMoney(value: number) {
  return `Rs. ${value.toLocaleString("en-PK", { maximumFractionDigits: 0 })}`;
}

export default async function TeamAnalyticsPage() {
  await requirePermission("legacyAdmin.area"); // Owner only until T4b
  const performance = await getAgentPerformance();

  return (
    <div>
      <h1 className="text-2xl font-semibold text-slate-900 dark:text-slate-100">Team Analytics</h1>
      <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">Per-agent performance for today. Assigned is every number the agent had today (new and carried forward); Used is how many of them they called.</p>

      {/* Fits a laptop screen: compact cells, the action buttons stacked in one narrow column; a very narrow window scrolls sideways instead of cutting buttons off. */}
      <div className="table-fit mt-6 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 shadow-sm">
        <table className="w-full text-left text-xs xl:text-sm">
          <thead className="border-b border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300">
            <tr>
              <th className="px-2 py-2 font-medium">Agent</th>
              <th className="px-2 py-2 font-medium">Status</th>
              <th className="px-2 py-2 font-medium">Duty</th>
              <th className="px-2 py-2 text-right font-medium">Assigned</th>
              <th className="px-2 py-2 text-right font-medium">Used</th>
              <th className="px-2 py-2 text-right font-medium">Attempted</th>
              <th className="px-2 py-2 text-right font-medium">Connected</th>
              <th className="px-2 py-2 text-right font-medium">Orders</th>
              <th className="px-2 py-2 text-right font-medium">Conversion</th>
              <th className="px-2 py-2 text-right font-medium">Revenue</th>
              <th className="px-2 py-2 text-right font-medium">AOV</th>
              <th className="px-2 py-2 text-right font-medium">Calls/order</th>
              <th className="px-2 py-2 font-medium">Actions</th>
            </tr>
          </thead>
          <tbody>
            {performance.map((p) => (
              <tr key={p.agent.id} className="border-b border-slate-100 dark:border-slate-800 align-top last:border-0">
                <td className="px-2 py-2 font-medium text-slate-900 dark:text-slate-100"><Link href={`/admin/agents/${p.agent.id}`} className="hover:underline">{p.agent.name}</Link></td>
                <td className="px-2 py-2 text-slate-600 dark:text-slate-300">{p.agent.agentStatus}</td>
                <td className="px-2 py-2">
                  <ToggleAgentDutyButton agentId={p.agent.id} onDuty={p.agent.onDuty} />
                </td>
                <td className="px-2 py-2 text-right tabular-nums text-slate-600 dark:text-slate-300">{p.assigned}</td>
                <td className="px-2 py-2 text-right tabular-nums text-slate-600 dark:text-slate-300">{p.used}</td>
                <td className="px-2 py-2 text-right tabular-nums text-slate-600 dark:text-slate-300">{p.attempted}</td>
                <td className="px-2 py-2 text-right tabular-nums text-slate-600 dark:text-slate-300">{p.connected}</td>
                <td className="px-2 py-2 text-right tabular-nums text-slate-600 dark:text-slate-300">{p.orders}</td>
                <td className="px-2 py-2 text-right tabular-nums text-slate-600 dark:text-slate-300">{p.conversionRate}%</td>
                <td className="px-2 py-2 text-right tabular-nums whitespace-nowrap text-slate-600 dark:text-slate-300">{formatMoney(p.revenue)}</td>
                <td className="px-2 py-2 text-right tabular-nums whitespace-nowrap text-slate-600 dark:text-slate-300">{formatMoney(p.averageOrderValue)}</td>
                <td className="px-2 py-2 text-right tabular-nums text-slate-600 dark:text-slate-300">{p.averageCallsPerOrder ?? "—"}</td>
                <td className="px-2 py-2">
                  <div className="flex flex-col items-start gap-1">
                    <ToggleAgentStatusButton agentId={p.agent.id} status={p.agent.agentStatus} />
                    <ResetPasswordButton userId={p.agent.id} userName={p.agent.name} />
                    <DeleteAgentButton agentId={p.agent.id} agentName={p.agent.name} />
                  </div>
                </td>
              </tr>
            ))}
            {performance.length === 0 && (
              <tr>
                <td colSpan={13} className="px-4 py-8 text-center text-slate-600 dark:text-slate-300">
                  No agents yet — add one below.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="mt-8">
        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Add agent</h2>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
          Creates a login the agent can use immediately.
        </p>
        <div className="mt-3">
          <AddAgentForm />
        </div>
      </div>
    </div>
  );
}
