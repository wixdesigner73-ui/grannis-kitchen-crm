"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/dal";
import { writeAudit } from "@/lib/audit";
import { computeNextContactDate } from "@/lib/calling";
import { recomputeCustomerAggregates } from "@/lib/customer-aggregates";
import { recomputeCustomerScore } from "@/lib/customer-scoring";
import { NEW_PRODUCT_SENTINEL } from "@/lib/constants";
import { checkSaleNote, DUPLICATE_SALE_WINDOW_MS, isDuplicateSale } from "@/lib/team/manager-sale";
import { clearCallStopEntry } from "@/lib/correction/db";
import { firstFailure, idField, isValidId, parseOrderRows, textField } from "@/lib/validation";

export type TeamSaleState = { error?: string } | undefined;

// The Owner or Manager records a sale for an agent (T-TEAM D): the customer ordered after a No Answer and the agent can no
// longer record it. The sale is credited to the chosen agent (default: the last agent who called), with "recorded by" and a
// required note, and counts in that agent's revenue. Commission is decided later (T15). It creates the same legacy order the
// "Ordered" outcome creates today; when pending sales exist (T10) it must become a pending sale instead.
export async function recordSaleForAgentAction(_state: TeamSaleState, formData: FormData): Promise<TeamSaleState> {
  const session = await requirePermission("sales.recordForAgent");

  const customerId = idField(formData.get("customerId"), "Customer");
  const agentId = idField(formData.get("agentId"), "Agent");
  const noteField = textField(formData.get("note"), "Note", { max: 1000, required: true });
  // Only products that are already in the catalog: a manager does not create new products here.
  const rowsField = parseOrderRows(formData.getAll("productId"), formData.getAll("quantity"), [], [], NEW_PRODUCT_SENTINEL);
  const invalid = firstFailure(customerId, agentId, noteField, rowsField);
  if (invalid || !customerId.ok || !agentId.ok || !rowsField.ok) return { error: invalid ?? "Check the form." };
  const note = checkSaleNote(noteField.ok ? noteField.value : null);
  if (!note.ok) return { error: note.error };
  const rows = rowsField.value.filter((r) => r.productId !== NEW_PRODUCT_SENTINEL);
  if (rows.length === 0) return { error: "Add at least one product." };

  // Corrected to Ordered (T-CORRECT): the sale is recorded on the agent's existing call instead of a new one, credited to that call's agent.
  const rawCorrect = formData.get("correctCallId");
  const correctCallId = typeof rawCorrect === "string" && rawCorrect !== "" ? rawCorrect : null;
  if (correctCallId !== null && !isValidId(correctCallId)) return { error: "Check the form." };
  const correctCall = correctCallId
    ? await prisma.callLog.findUnique({ where: { id: correctCallId }, select: { id: true, customerId: true, agentId: true, outcomeKey: true, originalOutcomeKey: true, resultingOrder: { select: { voidedAt: true } } } })
    : null;
  if (correctCallId !== null) {
    if (!correctCall || correctCall.customerId !== customerId.value) return { error: "The call to correct was not found for this customer." };
    if (correctCall.outcomeKey === "ORDERED" && correctCall.resultingOrder && !correctCall.resultingOrder.voidedAt) return { error: "This call is already an Ordered call." };
  }
  const creditedAgentId = correctCall ? correctCall.agentId : (agentId.value as string);

  const [customer, agent, orderedRule, products] = await Promise.all([
    prisma.customer.findUnique({ where: { id: customerId.value as string }, select: { id: true, name: true, attemptCount: true } }),
    prisma.user.findUnique({ where: { id: creditedAgentId }, select: { id: true, name: true, role: true } }),
    prisma.statusRule.findUnique({ where: { key: "ORDERED" } }),
    prisma.product.findMany({ where: { id: { in: rows.map((r) => r.productId) } }, select: { id: true, price: true } }),
  ]);
  if (!customer) return { error: "Customer not found." };
  if (!agent || agent.role !== "AGENT") return { error: "Choose an agent to credit." };
  const priceOf = new Map(products.map((p) => [p.id, Number(p.price)]));
  if (rows.some((r) => !priceOf.has(r.productId))) return { error: "One of the products no longer exists. Reload the page." };
  const items = rows.map((r) => ({ productId: r.productId, quantity: r.quantity, unitPrice: priceOf.get(r.productId) as number }));
  const total = items.reduce((sum, it) => sum + it.unitPrice * it.quantity, 0);

  const now = new Date();
  const recent = await prisma.callLog.findMany({
    where: { customerId: customer.id, agentId: agent.id, recordedById: { not: null }, createdAt: { gte: new Date(now.getTime() - DUPLICATE_SALE_WINDOW_MS) } },
    select: { customerId: true, agentId: true, createdAt: true, resultingOrder: { select: { totalAmount: true } } },
  });
  if (isDuplicateSale(recent.map((r) => ({ customerId: r.customerId, agentId: r.agentId, amount: Number(r.resultingOrder?.totalAmount ?? 0), at: r.createdAt })), { customerId: customer.id, agentId: agent.id, amount: total }, now)) {
    return { error: "This exact sale was just recorded. Check the list before recording it again." };
  }

  await prisma.$transaction(async (tx) => {
    const order = await tx.order.create({
      data: { source: "SEED", customerId: customer.id, orderDate: now, totalAmount: total, deliveryStatus: "DELIVERED", items: { create: items } },
    });
    await recomputeCustomerAggregates(tx, customer.id);
    // As for an "Ordered" call, except that nobody called: the call count and the last call date are left alone.
    await tx.customer.update({
      where: { id: customer.id },
      data: { currentStatusKey: "ORDERED", nextContactDate: orderedRule ? computeNextContactDate(orderedRule, now) : undefined },
    });
    await recomputeCustomerScore(tx, customer.id);
    let clearedStopEntryId: string | null = null;
    const callLog = correctCall
      ? await tx.callLog.update({
          where: { id: correctCall.id },
          data: { outcomeKey: "ORDERED", resultingOrderId: order.id, originalOutcomeKey: correctCall.originalOutcomeKey ?? correctCall.outcomeKey, correctedById: session.user.id, correctedAt: now, correctionNote: note.note },
        })
      : await tx.callLog.create({
          data: { customerId: customer.id, agentId: agent.id, recordedById: session.user.id, attemptNumber: customer.attemptCount, outcomeKey: "ORDERED", notes: note.note, resultingOrderId: order.id },
        });
    if (correctCall) {
      // the wrong disposition's consequences go: its Stop list entry (the sale note is the reason) and its callback
      clearedStopEntryId = await clearCallStopEntry(tx, { id: correctCall.id, customerId: customer.id }, { id: session.user.id }, note.note);
      await tx.callback.updateMany({ where: { sourceCallLogId: correctCall.id, completed: false }, data: { cancelledAt: now } });
      const stillBlocked = (await tx.stopListEntry.count({ where: { customerId: customer.id, clearedAt: null } })) > 0;
      if (!stillBlocked && (clearedStopEntryId || (await tx.callLog.findFirst({ where: { customerId: customer.id }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], select: { id: true } }))?.id === correctCall.id)) {
        await tx.customer.update({ where: { id: customer.id }, data: { blacklisted: orderedRule?.isBlacklist ?? false, callingEligible: orderedRule?.isCallingEligible ?? true } });
      }
      await writeAudit(tx, {
        actorId: session.user.id, action: "CALL_DISPOSITION_CORRECTED", targetType: "CallLog", targetId: correctCall.id,
        before: { outcomeKey: correctCall.outcomeKey }, after: { outcomeKey: "ORDERED" }, metadata: { note: note.note, customerId: customer.id, agentId: agent.id, orderId: order.id, clearedStopEntryId, via: "RECORD_SALE" },
      });
    }
    // The customer has ordered: the number leaves every list and any open callback is done.
    await tx.dailyAssignment.updateMany({ where: { customerId: customer.id, status: "PENDING" }, data: { status: "CANCELLED", endReason: "SALE_RECORDED" } });
    await tx.callback.updateMany({ where: { customerId: customer.id, completed: false }, data: { completed: true, completedAt: now } });
    await writeAudit(tx, {
      actorId: session.user.id, action: "SALE_RECORDED_BY_MANAGER", targetType: "Customer", targetId: customer.id,
      after: { creditedAgentId: agent.id, creditedAgent: agent.name, orderId: order.id, callLogId: callLog.id, total, items: items.map((i) => ({ productId: i.productId, quantity: i.quantity })), note: note.note },
    });
  });

  revalidatePath("/admin");
  revalidatePath("/admin/sales");
  revalidatePath("/agent");
  redirect(`/admin/sales?notice=recorded&to=${encodeURIComponent(agent.name)}`);
}
