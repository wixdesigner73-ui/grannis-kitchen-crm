"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/dal";
import { computeNextContactDate } from "@/lib/calling";
import { writeAudit } from "@/lib/audit";
import { addToStopList, ruleFromRow } from "@/lib/rules/db";
import { applyDisposition, type DispositionEffect } from "@/lib/rules/apply-disposition";
import { getSetting, isSwitchOn } from "@/lib/settings/store";
import { dateKeyToDbDate } from "@/lib/time";
import { recomputeCustomerAggregates } from "@/lib/customer-aggregates";
import { recomputeCustomerScore } from "@/lib/customer-scoring";
import { NEW_PRODUCT_SENTINEL } from "@/lib/constants";
import { firstFailure, futureDateTimeField, idField, keyField, parseOrderRows, textField, wholeNumberField } from "@/lib/validation";

export type RecordCallState = { error?: string; success?: boolean } | undefined;

export async function recordCallOutcome(_state: RecordCallState, formData: FormData): Promise<RecordCallState> {
  const session = await requireRole("AGENT", "ADMIN");

  // Everything from the form is untrusted: ids, numbers and text are checked
  // here before anything is read or written (src/lib/validation.ts).
  const customerIdField = idField(formData.get("customerId"), "Customer");
  const outcomeField = keyField(formData.get("outcomeKey"), "Outcome");
  if (!customerIdField.ok || !outcomeField.ok) {
    return { error: "Select an outcome before saving the call." };
  }
  const notesField = textField(formData.get("notes"), "Notes", { max: 2000 });
  const durationField = wholeNumberField(formData.get("callDurationSeconds"), "Call duration (seconds)", 0, 86_400);
  const followUpField = futureDateTimeField(formData.get("followUpAt"), "Follow-up time");
  const reasonField = textField(formData.get("reasonCode"), "Reason", { max: 20 });
  const preferredField = textField(formData.get("preferredCallTime"), "Preferred call time", { max: 20 });
  const orderRowsField = parseOrderRows(
    formData.getAll("productId"),
    formData.getAll("quantity"),
    formData.getAll("newProductName"),
    formData.getAll("newProductPrice"),
    NEW_PRODUCT_SENTINEL
  );
  const invalid = firstFailure(notesField, durationField, followUpField, orderRowsField, reasonField, preferredField);
  if (invalid) return { error: invalid };

  const customerId = customerIdField.value;
  const outcomeKey = outcomeField.value;
  const notes = notesField.ok ? notesField.value : null;
  const callDurationSeconds = durationField.ok ? durationField.value : null;
  const orderRows = orderRowsField.ok ? orderRowsField.value : [];

  const [customer, rule] = await Promise.all([
    prisma.customer.findUnique({ where: { id: customerId } }),
    prisma.statusRule.findUnique({ where: { key: outcomeKey } }),
  ]);

  if (!customer) return { error: "Customer not found." };
  if (!rule) return { error: "Unknown status." };
  if (customer.blacklisted) {
    return { error: "This customer is on the Do Not Call Again list and cannot be logged." };
  }

  const hasOrderItems = outcomeKey === "ORDERED" && orderRows.length > 0;

  if (outcomeKey === "ORDERED" && !hasOrderItems) {
    return { error: "Add at least one product for an order outcome." };
  }

  const now = new Date();

  // With RULES_MODE ON the disposition rules (src/lib/rules) decide the pause, the retry, the callback and the Stop
  // list. With it OFF (the default) none of that runs and the code below is exactly what it always was.
  const rulesOn = await isSwitchOn("RULES_MODE", prisma);
  let effect: Extract<DispositionEffect, { ok: true }> | null = null;
  if (rulesOn) {
    const result = applyDisposition({
      rule: ruleFromRow(rule),
      now,
      calendar: { schedules: [], closures: [] }, // Monday to Saturday 09:00 to 18:00 until the duty calendar screen (T13)
      windowMinutes: await getSetting("CALL_WINDOW_MINUTES", prisma),
      noAnswerStreak: customer.noAnswerStreak,
      note: notes,
      reasonCode: reasonField.ok ? reasonField.value : null,
      followUpAt: followUpField.ok ? followUpField.value : null,
    });
    if (!result.ok) return { error: result.error };
    effect = result;
  }

  // Follow Up lets the agent pin an exact date/time (e.g. "customer said
  // call back Tuesday at 3pm") instead of always using the status's
  // default recontact interval — this becomes both the customer's next
  // contact date and the callback's due date/time, so the agent is
  // reminded at that moment via the Callbacks page.
  let nextContactDate = computeNextContactDate(rule, now);
  if (outcomeKey === "FOLLOW_UP" && followUpField.ok && followUpField.value) {
    nextContactDate = followUpField.value;
  }
  if (effect) {
    // an outcome with no rule-based recontact (Ordered, until pending sales exist) keeps its old interval; a Stop list outcome has none
    nextContactDate = effect.nextContactAt ?? (effect.stop ? null : computeNextContactDate(rule, now));
  }

  const attemptNumber = customer.attemptCount + 1;

  await prisma.$transaction(async (tx) => {
    let resultingOrderId: string | undefined;

    if (hasOrderItems) {
      const existingIds = orderRows.filter((row) => row.productId !== NEW_PRODUCT_SENTINEL).map((row) => row.productId);
      const existingProducts = await tx.product.findMany({ where: { id: { in: existingIds } } });
      const priceById = new Map(existingProducts.map((p) => [p.id, Number(p.price)]));

      const items: { productId: string; quantity: number; unitPrice: number }[] = [];
      for (const row of orderRows) {
        const quantity = row.quantity;

        if (row.productId === NEW_PRODUCT_SENTINEL) {
          // Agent is adding a product that isn't in the catalog yet — create
          // it now so it also shows up in the admin Products dashboard.
          const unitPrice = row.newProductPrice ?? 0;
          const newProduct = await tx.product.create({
            data: { name: row.newProductName!, price: unitPrice, category: "Agent Added" },
          });
          items.push({ productId: newProduct.id, quantity, unitPrice });
        } else {
          const unitPrice = priceById.get(row.productId) ?? 0;
          items.push({ productId: row.productId, quantity, unitPrice });
        }
      }
      const totalAmount = items.reduce((sum, it) => sum + it.unitPrice * it.quantity, 0);

      const order = await tx.order.create({
        data: {
          source: "SEED",
          customerId,
          orderDate: now,
          totalAmount,
          deliveryStatus: "DELIVERED",
          items: { create: items },
        },
      });
      resultingOrderId = order.id;
      await recomputeCustomerAggregates(tx, customerId);
    }

    await tx.customer.update({
      where: { id: customerId },
      data: {
        currentStatusKey: outcomeKey,
        callingEligible: effect ? effect.stop === null : rule.isCallingEligible,
        blacklisted: effect ? effect.stop !== null : rule.isBlacklist,
        lastCallDate: now,
        lastCallOutcome: outcomeKey,
        nextContactDate,
        attemptCount: attemptNumber,
        ...(effect
          ? {
              callPausedUntil: effect.pausedUntil ? dateKeyToDbDate(effect.pausedUntil) : null,
              whatsappPausedUntil: effect.whatsappPausedUntil ? dateKeyToDbDate(effect.whatsappPausedUntil) : null,
              pauseReasonKey: effect.pausedUntil ? outcomeKey : null,
              noAnswerStreak: effect.noAnswerStreak,
              avoidWindowKey: effect.avoidWindowKey,
              ...(outcomeKey === "FOLLOW_UP" && preferredField.ok ? { preferredCallTime: preferredField.value } : {}),
            }
          : {}),
      },
    });

    await recomputeCustomerScore(tx, customerId);

    const callLog = await tx.callLog.create({
      data: {
        customerId,
        agentId: session.user.id,
        attemptNumber,
        outcomeKey,
        notes,
        callDurationSeconds,
        resultingOrderId,
        ...(effect ? { result: effect.result, reasonCode: reasonField.ok ? reasonField.value : null, timeWindowKey: effect.timeWindowKey } : {}),
      },
    });

    if (effect?.stop) {
      const added = await addToStopList(tx, { customerId, reason: effect.stop, note: notes, source: "DISPOSITION", addedById: session.user.id, callLogId: callLog.id });
      if (added.created) {
        await writeAudit(tx, { actorId: session.user.id, action: "STOPLIST_ADDED", targetType: "StopListEntry", targetId: added.entryId, after: { customerId, reason: effect.stop }, metadata: { source: "DISPOSITION", outcomeKey, note: notes } });
      }
    }

    // This call fulfills whatever earlier callback brought the customer up
    // again. Must run before creating the new callback below, or it would
    // immediately close the one we're about to create.
    await tx.callback.updateMany({
      where: { customerId, completed: false },
      data: { completed: true, completedAt: now },
    });

    // Rules mode: only a Follow Up makes a callback; every other pause is served by the daily list when it ends.
    const callbackDue = effect ? (effect.callback?.dueAt ?? null) : nextContactDate;
    if (callbackDue) {
      await tx.callback.create({
        data: {
          customerId,
          agentId: customer.assignedAgentId,
          dueDate: callbackDue,
          sourceCallLogId: callLog.id,
        },
      });
    }

    // A logged call — any outcome, not just a sale — counts the lead as
    // worked (spec §25C), so it drops off today's remaining queue.
    await tx.dailyAssignment.updateMany({
      where: { customerId, status: "PENDING" },
      data: { status: "COMPLETED", completedAt: now },
    });
  });

  revalidatePath(`/admin/customers/${customerId}`);
  revalidatePath(`/agent/customers/${customerId}`);
  revalidatePath("/agent");
  revalidatePath("/admin/assignments");
  revalidatePath("/admin/products");

  return { success: true };
}

export type AddNoteState = { error?: string } | undefined;

export async function addCustomerNote(_state: AddNoteState, formData: FormData): Promise<AddNoteState> {
  const session = await requireRole("AGENT", "ADMIN");

  const customerIdField = idField(formData.get("customerId"), "Customer");
  const bodyField = textField(formData.get("body"), "Note", { max: 5000, required: true });
  if (!customerIdField.ok || !bodyField.ok || bodyField.value === null) {
    return { error: bodyField.ok ? "Note cannot be empty." : bodyField.error };
  }
  const customerId = customerIdField.value;
  const body = bodyField.value;
  if (!(await prisma.customer.findUnique({ where: { id: customerId }, select: { id: true } }))) {
    return { error: "Customer not found." };
  }

  await prisma.customerNote.create({
    data: { customerId, authorId: session.user.id, body },
  });

  revalidatePath(`/admin/customers/${customerId}`);
  revalidatePath(`/agent/customers/${customerId}`);
}
