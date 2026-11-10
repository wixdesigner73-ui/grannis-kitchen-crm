import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { CallLogForm } from "@/components/call-log-form";
import { NoteForm } from "@/components/note-form";
import { CorrectDispositionForm } from "@/components/correct-disposition-form";
import { CorrectionNote } from "@/components/correction-note";
import { EditCustomerForm } from "@/components/edit-customer-form";
import { computeRecommendation, type PurchaseHistory } from "@/lib/recommendations";
import { isSwitchOn } from "@/lib/settings/store";

function formatMoney(value: unknown) {
  return `Rs. ${Number(value).toLocaleString("en-PK", { maximumFractionDigits: 0 })}`;
}

function formatDate(value: Date | null) {
  if (!value) return "—";
  return value.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}

function formatDateTime(value: Date | null) {
  if (!value) return "—";
  return value.toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

// recordSaleHref is given on the Owner's screen only: a link to record a sale for an agent (T-TEAM D).
// correctReturnTo is given on the Owner's screen only: it shows "Correct disposition" on each call (T-CORRECT).
export async function CustomerProfileView({ customerId, recordSaleHref, correctReturnTo }: { customerId: string; recordSaleHref?: string; correctReturnTo?: string }) {
  const rulesOn = await isSwitchOn("RULES_MODE", prisma);
  const [customer, statusRules, products] = await Promise.all([
    prisma.customer.findUnique({
      where: { id: customerId },
      include: {
        currentStatus: true,
        assignedAgent: true,
        notes: { include: { author: true }, orderBy: { createdAt: "desc" } },
        orders: {
          orderBy: { orderDate: "desc" },
          include: { items: { include: { product: true } } },
        },
        callLogs: { include: { agent: true, recordedBy: { select: { name: true } }, correctedBy: { select: { name: true } }, resultingOrder: { select: { totalAmount: true, voidedAt: true } } }, orderBy: [{ createdAt: "desc" }, { id: "desc" }] },
      },
    }),
    prisma.statusRule.findMany({ orderBy: { sortOrder: "asc" } }),
    prisma.product.findMany({ orderBy: { name: "asc" } }),
  ]);

  if (!customer) notFound();

  const purchases: PurchaseHistory = new Map();
  for (const order of customer.orders) {
    for (const item of order.items) {
      purchases.set(item.product.name, (purchases.get(item.product.name) ?? 0) + item.quantity);
    }
  }
  const recommendation = computeRecommendation(purchases);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900 dark:text-slate-100">{customer.name}</h1>
        {recordSaleHref && (
          <p className="mt-1 text-sm">
            <Link href={recordSaleHref} className="text-slate-700 dark:text-slate-200 underline">
              Record a sale for an agent
            </Link>
          </p>
        )}
        <div className="mt-2">
          <EditCustomerForm
            customer={{
              id: customer.id,
              name: customer.name,
              phone: customer.phone,
              email: customer.email,
              address: customer.address,
              city: customer.city,
            }}
          />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <InfoCard label="Current status" value={customer.currentStatus.label} />
        <InfoCard label="Segment" value={customer.segment ?? "—"} />
        <InfoCard label="Priority score" value={customer.priorityScore !== null ? String(customer.priorityScore) : "—"} />
        <InfoCard label="Assigned agent" value={customer.assignedAgent?.name ?? "Unassigned"} />
        <InfoCard label="Calling eligible" value={customer.callingEligible ? "Yes" : "No"} />
        <InfoCard label="Blacklisted" value={customer.blacklisted ? "Yes" : "No"} />
        <InfoCard label="Total orders" value={String(customer.totalOrders)} />
        <InfoCard label="Lifetime value" value={formatMoney(customer.lifetimeValue)} />
        <InfoCard label="Average order value" value={formatMoney(customer.averageOrderValue)} />
        <InfoCard label="Last order" value={formatDate(customer.lastOrderDate)} />
        <InfoCard label="First order" value={formatDate(customer.firstOrderDate)} />
        <InfoCard
          label="Average reorder cycle"
          value={customer.averageReorderDays ? `${customer.averageReorderDays} days` : "—"}
        />
        <InfoCard label="Expected reorder" value={formatDate(customer.expectedReorderDate)} />
        <InfoCard label="Next contact" value={formatDateTime(customer.nextContactDate)} />
      </div>

      {recommendation && (
        <div className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950 p-4">
          <p className="text-sm font-medium text-emerald-800 dark:text-emerald-200">Recommended: {recommendation.product}</p>
          <p className="mt-1 text-sm text-emerald-700 dark:text-emerald-300">{recommendation.reason}</p>
        </div>
      )}

      <div>
        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Log a call</h2>
        <div className="mt-3">
          {customer.blacklisted ? (
            <p className="rounded-lg border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950 p-3 text-sm text-red-700 dark:text-red-300">
              This customer is on the Do Not Call Again list and cannot be called.
            </p>
          ) : (
            <CallLogForm
              customerId={customer.id}
              statuses={statusRules.map((r) =>
                rulesOn
                  ? { key: r.key, label: r.label, noteRequired: r.noteRequired, reasonRequired: r.reasonRequired, callbackRequired: r.callbackRequired, stopsCustomer: r.stopReason !== null }
                  : { key: r.key, label: r.label }
              )}
              products={products.map((p) => ({ id: p.id, name: p.name, price: Number(p.price) }))}
            />
          )}
        </div>
      </div>

      <div>
        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Call history</h2>
        <div className="mt-3 space-y-2">
          {customer.callLogs.map((log, index) => (
            <div key={log.id} className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-3 text-sm shadow-sm">
              <div className="flex items-center justify-between">
                <span className="font-medium text-slate-900 dark:text-slate-100">
                  Attempt {log.attemptNumber} · {statusRules.find((r) => r.key === log.outcomeKey)?.label ?? log.outcomeKey}
                </span>
                <span className="text-xs text-slate-600 dark:text-slate-300">{formatDate(log.createdAt)}</span>
              </div>
              {log.notes && <p className="mt-1 text-slate-600 dark:text-slate-300">{log.notes}</p>}
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">by {log.agent.name}</p>
              <CorrectionNote
                correctedByName={log.correctedBy?.name}
                originalLabel={log.originalOutcomeKey ? (statusRules.find((r) => r.key === log.originalOutcomeKey)?.label ?? log.originalOutcomeKey) : null}
                correctedAt={log.correctedAt}
                note={log.correctionNote}
                recordedByName={log.recordedBy?.name}
                voided={!!log.resultingOrder?.voidedAt}
              />
              {correctReturnTo && (
                <div className="mt-2">
                  <CorrectDispositionForm
                    callLogId={log.id}
                    currentKey={log.outcomeKey}
                    currentLabel={statusRules.find((r) => r.key === log.outcomeKey)?.label ?? log.outcomeKey}
                    statuses={statusRules.map((r) => (rulesOn ? { key: r.key, label: r.label, callbackRequired: r.callbackRequired, reasonRequired: r.reasonRequired } : { key: r.key, label: r.label }))}
                    orderAmountLabel={log.resultingOrder && !log.resultingOrder.voidedAt ? formatMoney(log.resultingOrder.totalAmount) : null}
                    returnTo={correctReturnTo}
                    isLatestCall={index === 0}
                  />
                </div>
              )}
            </div>
          ))}
          {customer.callLogs.length === 0 && <p className="text-sm text-slate-600 dark:text-slate-300">No calls logged yet.</p>}
        </div>
      </div>

      <div>
        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Purchase history</h2>
        <div className="mt-3 space-y-3">
          {customer.orders.map((order) => (
            <div key={order.id} className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-4 shadow-sm">
              <div className="flex items-center justify-between text-sm">
                <span className={`font-medium text-slate-900 dark:text-slate-100 ${order.voidedAt ? "line-through opacity-60" : ""}`}>{formatDate(order.orderDate)}{order.voidedAt ? " · VOIDED" : ""}</span>
                <span className="text-slate-600 dark:text-slate-300">{order.deliveryStatus}</span>
                <span className={`font-medium text-slate-900 dark:text-slate-100 ${order.voidedAt ? "line-through opacity-60" : ""}`}>{formatMoney(order.totalAmount)}</span>
              </div>
              <ul className="mt-2 space-y-1 text-sm text-slate-600 dark:text-slate-300">
                {order.items.map((item) => (
                  <li key={item.id}>
                    {item.product.name} × {item.quantity}
                  </li>
                ))}
              </ul>
            </div>
          ))}
          {customer.orders.length === 0 && <p className="text-sm text-slate-600 dark:text-slate-300">No orders yet.</p>}
        </div>
      </div>

      <div>
        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Notes</h2>
        <div className="mt-3">
          <NoteForm customerId={customer.id} />
        </div>
        <div className="mt-3 space-y-2">
          {customer.notes.map((note) => (
            <div key={note.id} className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-3 text-sm shadow-sm">
              <p className="text-slate-700 dark:text-slate-200">{note.body}</p>
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                {note.author.name} · {formatDate(note.createdAt)}
              </p>
            </div>
          ))}
          {customer.notes.length === 0 && <p className="text-sm text-slate-600 dark:text-slate-300">No notes yet.</p>}
        </div>
      </div>
    </div>
  );
}

function InfoCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-4 shadow-sm">
      <p className="text-xs text-slate-600 dark:text-slate-300">{label}</p>
      <p className="mt-1 text-sm font-medium text-slate-900 dark:text-slate-100">{value}</p>
    </div>
  );
}
