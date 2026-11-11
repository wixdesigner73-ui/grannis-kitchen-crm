import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/dal";
import { formatKarachi } from "@/lib/time";
import { CallAgentForm } from "@/components/call-agent-form";

// T-HISTORY: who each name in the old etaps call log is. Owner and Manager; the answer is checked on the server again
// (src/lib/actions/call-agents.ts). The call-history import refuses to run while any name here is still "to confirm".
export default async function CallAgentsPage() {
  await requirePermission("etapsUsers.map");
  const [aliases, users] = await Promise.all([
    prisma.callAgentAlias.findMany({ orderBy: [{ callCount: "desc" }] }),
    prisma.user.findMany({ where: { role: { in: ["AGENT", "MANAGER", "ADMIN"] } }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
  ]);
  const pending = aliases.filter((a) => a.kind === "PENDING").length;
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">Call agent names</h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
          The old call log spells the same person in several ways (Miss, Mr, extra spaces); they are already joined below. Say who each one is.
          The call history is imported only when every name has an answer.
        </p>
        <p className={`mt-2 text-sm font-medium ${pending > 0 ? "text-amber-700 dark:text-amber-400" : "text-green-700 dark:text-green-400"}`}>
          {aliases.length === 0 ? "No names yet: the call files have not been read." : pending > 0 ? `${pending} of ${aliases.length} names still to confirm.` : "Every name is confirmed."}
        </p>
      </div>
      {aliases.length > 0 && (
        <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-700">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 dark:bg-slate-900 text-xs uppercase text-slate-500 dark:text-slate-400">
              <tr><th className="px-3 py-2">Name</th><th className="px-3 py-2">Spellings</th><th className="px-3 py-2 text-right">Calls</th><th className="px-3 py-2">First call</th><th className="px-3 py-2">Last call</th><th className="px-3 py-2">Who is this?</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-700">
              {aliases.map((a) => (
                <tr key={a.key} className="align-top">
                  <td className="px-3 py-2 font-medium text-slate-900 dark:text-slate-100">{a.label}</td>
                  <td className="px-3 py-2 text-xs text-slate-500 dark:text-slate-400">{(a.spellings as string[]).map((s) => `“${s}”`).join(" ")}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{a.callCount.toLocaleString("en-US")}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{a.firstCallAt ? formatKarachi(a.firstCallAt).slice(0, 10) : ""}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{a.lastCallAt ? formatKarachi(a.lastCallAt).slice(0, 10) : ""}</td>
                  <td className="px-3 py-2"><CallAgentForm aliasKey={a.key} kind={a.kind} userId={a.userId} users={users} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
