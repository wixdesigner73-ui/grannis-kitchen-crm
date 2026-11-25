import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/dal";
import { can } from "@/lib/permissions";
import { ListAssignForm, MoveForm, SearchAndAssign } from "@/components/manual-assign-forms";

// Assign by hand (Owner and Manager): one customer, a pasted or uploaded list of phone numbers, or the remaining numbers of one
// agent moved to another. Every number is checked against the rules first; the Stop list is never overridden, and only the Owner
// may override the other refusals. The customer's owner is never changed. Every action checks the permission again on the server.
export default async function ManualAssignPage() {
  const session = await requirePermission("assignments.manual");
  const canOverride = can(session.user.effectiveRole, "assignments.override");
  const agents = await prisma.user.findMany({ where: { role: "AGENT" }, select: { id: true, name: true, agentStatus: true, onDuty: true }, orderBy: { name: "asc" } });
  const receivers = agents.filter((a) => a.agentStatus === "ACTIVE").map((a) => ({ id: a.id, name: a.name, onDuty: a.onDuty }));
  const sources = agents.map((a) => ({ id: a.id, name: a.name, onDuty: a.onDuty, active: a.agentStatus === "ACTIVE" }));
  const box = "space-y-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-5 shadow-sm";
  const h2 = "text-lg font-semibold text-slate-900 dark:text-slate-100";
  const note = "max-w-3xl text-sm text-slate-600 dark:text-slate-300";
  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900 dark:text-slate-100">Assign by hand</h1>
        <p className={`mt-1 ${note}`}>
          A number is refused with its reason if it is on the Stop list, has no usable phone, is not in the CRM, or (unless the Owner overrides) was ordered recently, is paused or was called recently.
          A number already with another agent is only moved when you choose to. Who assigned what is kept in the{" "}
          <Link href="/admin/assignments/record" className="underline">assigned numbers record</Link>.
        </p>
      </div>
      <section className={box} aria-label="One customer">
        <h2 className={h2}>One customer</h2>
        <SearchAndAssign agents={receivers} canOverride={canOverride} />
      </section>
      <section className={box} aria-label="A list of numbers">
        <h2 className={h2}>A list of phone numbers</h2>
        <p className={note}>Paste the numbers or upload a .csv / .txt file. You will see what would happen to each number before anything is assigned.</p>
        <ListAssignForm agents={receivers} canOverride={canOverride} />
      </section>
      <section className={box} aria-label="Move remaining numbers">
        <h2 className={h2}>Move the remaining numbers to another agent</h2>
        <p className={note}>For an agent who is away or deactivated. Only numbers still to be called move; numbers already called stay in the record.</p>
        <MoveForm from={sources} to={receivers} canOverride={canOverride} />
      </section>
    </div>
  );
}
