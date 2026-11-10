"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/dal";
import { writeAudit } from "@/lib/audit";
import { recomputeCustomerAggregates } from "@/lib/customer-aggregates";
import { recomputeCustomerScore } from "@/lib/customer-scoring";
import { addToStopList, ruleFromRow } from "@/lib/rules/db";
import { clearCallStopEntry } from "@/lib/correction/db";
import { getSetting, isSwitchOn } from "@/lib/settings/store";
import { dateKeyToDbDate } from "@/lib/time";
import { appliesToCustomer, decideCorrection, planCorrectedState, streakBefore } from "@/lib/correction/plan";
import { firstFailure, futureDateTimeField, idField, keyField, textField } from "@/lib/validation";

export type CorrectionState = { error?: string; success?: string } | undefined;

// Only paths inside the admin area, so the "go back to" field cannot send a manager anywhere else.
function safeReturnTo(value: FormDataEntryValue | null): string {
  const v = typeof value === "string" ? value : "";
  return v.startsWith("/admin") && !v.startsWith("//") && !v.includes("\\") ? v : "/admin/reports/calls";
}

// The Owner or a Manager corrects a call an agent logged with the wrong disposition (T-CORRECT). The original outcome, who
// corrected it and when are kept on the call; the customer, the callback, the Stop list and the order are brought to what they
// would be had the right disposition been chosen at the original call time. Nothing is deleted.
export async function correctCallDispositionAction(_state: CorrectionState, formData: FormData): Promise<CorrectionState> {
  const session = await requirePermission("calls.correct");

  const callIdField = idField(formData.get("callLogId"), "Call");
  const newKeyField = keyField(formData.get("newOutcomeKey"), "New disposition");
  const expectedField = keyField(formData.get("expectedOutcomeKey"), "Current disposition");
  const noteField = textField(formData.get("note"), "Reason", { max: 1000 }); // the reason is checked by decideCorrection (not needed when going to Record a sale)
  const followUpField = futureDateTimeField(formData.get("followUpAt"), "Follow-up time");
  const reasonField = textField(formData.get("reasonCode"), "Reason code", { max: 20 });
  const invalid = firstFailure(callIdField, newKeyField, expectedField, noteField, followUpField, reasonField);
  if (invalid || !callIdField.ok || !newKeyField.ok || !expectedField.ok) return { error: invalid ?? "Check the form." };
  const returnTo = safeReturnTo(formData.get("returnTo"));
  const voidConfirmed = formData.get("confirmVoid") === "on";

  const call = await prisma.callLog.findUnique({
    where: { id: callIdField.value as string },
    include: { customer: true, resultingOrder: { select: { id: true, totalAmount: true, voidedAt: true } } },
  });
  if (!call) return { error: "Call not found." };
  if (call.outcomeKey !== expectedField.value) return { error: "This call was changed in the meantime. Reload the page and try again." };

  const newKey = newKeyField.value as string;
  const rule = await prisma.statusRule.findUnique({ where: { key: newKey } });
  if (!rule) return { error: "Unknown disposition." };

  const hasLiveOrder = !!call.resultingOrder && !call.resultingOrder.voidedAt;
  const decision = decideCorrection({ oldKey: call.outcomeKey, newKey, note: noteField.ok ? noteField.value : null, hasLiveOrder, voidConfirmed });
  if (!decision.ok) {
    if ("recordSale" in decision) {
      // Corrected to Ordered: nothing is guessed here. Record a sale, credited to the agent of this call.
      redirect(`/admin/sales/new?customer=${call.customerId}&agent=${call.agentId}&correctCall=${call.id}`);
    }
    return { error: decision.error };
  }

  const latest = await prisma.callLog.findFirst({ where: { customerId: call.customerId }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], select: { id: true } });
  const onCustomer = appliesToCustomer(call.id, latest?.id ?? null);
  const rulesOn = await isSwitchOn("RULES_MODE", prisma);

  // The new state of the customer, dated from the original call (only when it is their latest call).
  let planned: ReturnType<typeof planCorrectedState> | null = null;
  if (onCustomer) {
    const before = rulesOn
      ? await prisma.callLog.findMany({ where: { customerId: call.customerId, recordedById: null, createdAt: { lt: call.createdAt } }, orderBy: { createdAt: "desc" }, take: 20, select: { result: true } })
      : [];
    planned = planCorrectedState({
      rulesOn,
      rule: { ...ruleFromRow(rule), recontactDays: rule.recontactDays, isCallingEligible: rule.isCallingEligible, isBlacklist: rule.isBlacklist },
      callAt: call.createdAt,
      calendar: { schedules: [], closures: [] },
      windowMinutes: rulesOn ? await getSetting("CALL_WINDOW_MINUTES", prisma) : 120,
      noAnswerStreakBefore: streakBefore(before.map((b) => b.result)),
      note: decision.note,
      reasonCode: reasonField.ok ? reasonField.value : null,
      followUpAt: followUpField.ok ? followUpField.value : null,
    });
    if (!planned.ok) return { error: planned.error };
  }

  const now = new Date();
  const summary = await prisma.$transaction(async (tx) => {
    const fresh = await tx.callLog.findUnique({ where: { id: call.id }, select: { outcomeKey: true, resultingOrder: { select: { voidedAt: true } } } });
    if (!fresh || fresh.outcomeKey !== call.outcomeKey) return { conflict: true as const };

    let voidedOrderId: string | null = null;
    if (decision.voidOrder && call.resultingOrder) {
      await tx.order.update({ where: { id: call.resultingOrder.id }, data: { voidedAt: now, voidedById: session.user.id, voidReason: decision.note } });
      voidedOrderId = call.resultingOrder.id;
      await writeAudit(tx, {
        actorId: session.user.id, action: "ORDER_VOIDED", targetType: "Order", targetId: call.resultingOrder.id,
        before: { customerId: call.customerId, amount: Number(call.resultingOrder.totalAmount) }, after: { voidedAt: now }, metadata: { reason: decision.note, callLogId: call.id, agentId: call.agentId },
      });
    }

    // The old disposition's Stop list entry: cleared, with the written reason (the correction note).
    const clearedStopEntryId = await clearCallStopEntry(tx, call, { id: session.user.id }, decision.note);

    // The callback this call created: moved to the new date, or cancelled (never deleted).
    const callback = await tx.callback.findUnique({ where: { sourceCallLogId: call.id } });
    let callbackChange: "none" | "cancelled" | "moved" | "created" = "none";
    const newDue = planned && planned.ok ? planned.state.callbackDue : null;
    if (callback && !callback.completed) {
      if (newDue) { await tx.callback.update({ where: { id: callback.id }, data: { dueDate: newDue } }); callbackChange = "moved"; }
      else { await tx.callback.update({ where: { id: callback.id }, data: { completed: true, completedAt: now, cancelledAt: now } }); callbackChange = "cancelled"; }
    } else if (!callback && newDue && onCustomer) {
      await tx.callback.create({ data: { customerId: call.customerId, agentId: call.customer.assignedAgentId, dueDate: newDue, sourceCallLogId: call.id } });
      callbackChange = "created";
    }

    // The customer: only when this is their latest call. An older call is corrected as a record.
    let stopAdded = false;
    if (planned && planned.ok) {
      const s = planned.state;
      await tx.customer.update({
        where: { id: call.customerId },
        data: {
          currentStatusKey: s.currentStatusKey, callingEligible: s.callingEligible, blacklisted: s.blacklisted, lastCallOutcome: s.lastCallOutcome, nextContactDate: s.nextContactDate,
          ...(s.rules
            ? {
                callPausedUntil: s.rules.callPausedUntil ? dateKeyToDbDate(s.rules.callPausedUntil) : null,
                whatsappPausedUntil: s.rules.whatsappPausedUntil ? dateKeyToDbDate(s.rules.whatsappPausedUntil) : null,
                pauseReasonKey: s.rules.pauseReasonKey, noAnswerStreak: s.rules.noAnswerStreak, avoidWindowKey: s.rules.avoidWindowKey,
              }
            : {}),
        },
      });
      if (s.stop) {
        const added = await addToStopList(tx, { customerId: call.customerId, reason: s.stop, note: decision.note, source: "DISPOSITION", addedById: session.user.id, callLogId: call.id });
        stopAdded = added.created;
        if (added.created) await writeAudit(tx, { actorId: session.user.id, action: "STOPLIST_ADDED", targetType: "StopListEntry", targetId: added.entryId, after: { customerId: call.customerId, reason: s.stop }, metadata: { source: "CALL_CORRECTION", callLogId: call.id } });
      } else if (rulesOn) {
        // another active Stop list entry (from somewhere else) still blocks the customer
        const remaining = await tx.stopListEntry.count({ where: { customerId: call.customerId, clearedAt: null } });
        if (remaining > 0) await tx.customer.update({ where: { id: call.customerId }, data: { blacklisted: true, callingEligible: false } });
      }
    }

    await tx.callLog.update({
      where: { id: call.id },
      data: {
        outcomeKey: newKey,
        originalOutcomeKey: call.originalOutcomeKey ?? call.outcomeKey, // the very first outcome stays; later corrections are in the audit log
        correctedById: session.user.id, correctedAt: now, correctionNote: decision.note,
        ...(planned && planned.ok && planned.state.rules ? { result: planned.state.rules.result, timeWindowKey: planned.state.rules.timeWindowKey } : {}),
      },
    });

    if (decision.voidOrder) {
      await recomputeCustomerAggregates(tx, call.customerId);
    }
    await recomputeCustomerScore(tx, call.customerId);

    await writeAudit(tx, {
      actorId: session.user.id, action: "CALL_DISPOSITION_CORRECTED", targetType: "CallLog", targetId: call.id,
      before: { outcomeKey: call.outcomeKey }, after: { outcomeKey: newKey },
      metadata: { note: decision.note, customerId: call.customerId, agentId: call.agentId, appliedToCustomer: onCustomer, voidedOrderId, clearedStopEntryId, stopAdded, callback: callbackChange, rulesMode: rulesOn },
    });
    return { conflict: false as const };
  });
  if (summary.conflict) return { error: "This call was changed in the meantime. Reload the page and try again." };

  revalidatePath("/admin");
  revalidatePath("/admin/reports/calls");
  revalidatePath("/admin/sales");
  revalidatePath("/admin/callbacks");
  revalidatePath(`/admin/customers/${call.customerId}`);
  revalidatePath("/agent");
  redirect(`${returnTo}${returnTo.includes("?") ? "&" : "?"}notice=corrected`);
}
