import { CustomerProfileView } from "@/components/customer-profile-view";
import { AssignOneForm } from "@/components/manual-assign-forms";
import { requirePermission } from "@/lib/dal";
import { can } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { isValidId } from "@/lib/validation";

export default async function CustomerProfilePage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requirePermission("legacyAdmin.area"); // Owner only until T4b
  const { id } = await params;
  // T-ASSIGN: give this customer to an agent from here (the rules are checked first; the owner of the customer is not changed)
  const canAssign = isValidId(id) && can(session.user.effectiveRole, "assignments.manual");
  const [agents, open] = canAssign
    ? await Promise.all([
        prisma.user.findMany({ where: { role: "AGENT", agentStatus: "ACTIVE" }, select: { id: true, name: true, onDuty: true }, orderBy: { name: "asc" } }),
        prisma.dailyAssignment.findFirst({ where: { customerId: id, status: "PENDING" }, orderBy: { assignDate: "desc" }, select: { agent: { select: { name: true } } } }),
      ])
    : [[], null];
  return (
    <div className="space-y-8">
      <CustomerProfileView customerId={id} recordSaleHref={`/admin/sales/new?customer=${id}`} correctReturnTo={`/admin/customers/${id}`} />
      {canAssign && (
        <section className="space-y-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-5 shadow-sm" aria-label="Assign to an agent">
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Assign to an agent</h2>
          <p className="max-w-3xl text-sm text-slate-600 dark:text-slate-300">
            {open ? `Now assigned to ${open.agent.name}. ` : "Not assigned to anyone right now. "}
            The number is checked first (Stop list, recent order, pauses); only the Owner can override a refusal, never the Stop list.
          </p>
          <AssignOneForm customerId={id} assignedTo={open?.agent.name ?? null} agents={agents} canOverride={can(session.user.effectiveRole, "assignments.override")} />
        </section>
      )}
    </div>
  );
}
