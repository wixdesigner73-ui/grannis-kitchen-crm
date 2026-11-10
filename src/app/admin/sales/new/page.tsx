import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/dal";
import { formatKarachi } from "@/lib/time";
import { isValidId } from "@/lib/validation";
import { defaultCreditedAgent } from "@/lib/team/manager-sale";
import { formatItems } from "@/lib/team/revenue";
import { TeamSaleForm } from "@/components/team-sale-form";

// The form for one customer (Owner and Manager). The agent to credit is preselected: the last agent who called this customer,
// otherwise the agent of their latest assignment, otherwise their assigned agent. The recent orders are shown so a sale that
// is already in the system is not recorded a second time.
export const dynamic = "force-dynamic";

export default async function RecordSalePage({ searchParams }: { searchParams: Promise<{ customer?: string; correctCall?: string }> }) {
  await requirePermission("sales.recordForAgent");
  const { customer: customerId, correctCall: correctCallId } = await searchParams;
  if (!customerId || !isValidId(customerId)) notFound();
  if (correctCallId && !isValidId(correctCallId)) notFound();

  const customer = await prisma.customer.findUnique({
    where: { id: customerId },
    select: {
      id: true, name: true, phone: true, assignedAgentId: true, blacklisted: true,
      orders: { where: { voidedAt: null }, orderBy: { orderDate: "desc" }, take: 3, select: { id: true, orderDate: true, totalAmount: true, items: { select: { quantity: true, product: { select: { name: true } } } } } },
    },
  });
  if (!customer) notFound();

  const [lastCall, lastAssignment, agents, products] = await Promise.all([
    prisma.callLog.findFirst({ where: { customerId: customer.id, recordedById: null }, orderBy: { createdAt: "desc" }, select: { agentId: true, createdAt: true, outcomeKey: true, agent: { select: { name: true } } } }),
    prisma.dailyAssignment.findFirst({ where: { customerId: customer.id }, orderBy: { createdAt: "desc" }, select: { agentId: true } }),
    prisma.user.findMany({ where: { role: "AGENT" }, orderBy: [{ agentStatus: "asc" }, { name: "asc" }], select: { id: true, name: true, agentStatus: true } }),
    prisma.product.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true, price: true } }),
  ]);
  // T-CORRECT: opened from "Correct disposition" with Ordered chosen. The sale goes on that call and is credited to its agent.
  const correctCall = correctCallId
    ? await prisma.callLog.findFirst({ where: { id: correctCallId, customerId: customer.id }, select: { id: true, agentId: true, outcomeKey: true, createdAt: true, agent: { select: { name: true } } } })
    : null;
  if (correctCallId && !correctCall) notFound();
  const defaultAgentId = correctCall?.agentId ?? defaultCreditedAgent({ lastCallAgentId: lastCall?.agentId, lastAssignmentAgentId: lastAssignment?.agentId, assignedAgentId: customer.assignedAgentId });

  return (
    <div className="space-y-6">
      <div>
        <Link href="/admin/sales" className="text-sm text-slate-600 dark:text-slate-300 underline">
          ← Record a sale for an agent
        </Link>
        <h1 className="mt-1 text-2xl font-semibold text-slate-900 dark:text-slate-100">{customer.name}</h1>
        <p className="text-sm text-slate-600 dark:text-slate-300">{customer.phone}</p>
        {lastCall && (
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
            Last call: {lastCall.agent.name}, {formatKarachi(lastCall.createdAt)}, outcome {lastCall.outcomeKey}.
          </p>
        )}
        {customer.blacklisted && <p className="mt-2 rounded-lg border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950 p-3 text-sm text-red-700 dark:text-red-300">This customer is on the Do Not Call list. You can still record a sale they made themselves.</p>}
      </div>

      {customer.orders.length > 0 && (
        <section aria-label="Recent orders">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Their latest orders (check this sale is not already there)</h2>
          <ul className="mt-2 space-y-1 text-sm text-slate-700 dark:text-slate-200">
            {customer.orders.map((o) => (
              <li key={o.id}>
                {formatKarachi(o.orderDate).slice(0, 10)} · Rs. {Number(o.totalAmount).toLocaleString("en-PK", { maximumFractionDigits: 0 })} · {formatItems(o.items.map((i) => ({ name: i.product.name, quantity: i.quantity })))}
              </li>
            ))}
          </ul>
        </section>
      )}

      {correctCall && (
        <p className="rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950 p-3 text-sm text-amber-800 dark:text-amber-200">
          Correcting the call logged by {correctCall.agent.name} on {formatKarachi(correctCall.createdAt)} (now &ldquo;{correctCall.outcomeKey}&rdquo;) to Ordered. The sale is credited to {correctCall.agent.name}, and the wrong disposition&rsquo;s callback or Stop list entry is removed.
        </p>
      )}

      <TeamSaleForm
        correctCallId={correctCall?.id ?? null}
        customerId={customer.id}
        agents={agents.map((a) => ({ id: a.id, name: a.name, inactive: a.agentStatus !== "ACTIVE" }))}
        defaultAgentId={defaultAgentId}
        products={products.map((p) => ({ id: p.id, name: p.name, price: Number(p.price) }))}
      />
    </div>
  );
}
