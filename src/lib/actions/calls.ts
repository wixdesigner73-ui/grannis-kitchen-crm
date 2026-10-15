"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/dal";
import { computeNextContactDate } from "@/lib/calling";
import { recomputeCustomerAggregates } from "@/lib/customer-aggregates";
import { recomputeCustomerScore } from "@/lib/customer-scoring";
import { NEW_PRODUCT_SENTINEL } from "@/lib/constants";

export type RecordCallState = { error?: string; success?: boolean } | undefined;

export async function recordCallOutcome(_state: RecordCallState, formData: FormData): Promise<RecordCallState> {
  const session = await requireRole("AGENT", "ADMIN");

  const customerId = formData.get("customerId") as string | null;
  const outcomeKey = formData.get("outcomeKey") as string | null;
  const notes = (formData.get("notes") as string | null)?.trim() || null;
  const callDurationRaw = formData.get("callDurationSeconds") as string | null;
  const callDurationSeconds = callDurationRaw ? Number(callDurationRaw) : null;

  if (!customerId || !outcomeKey) {
    return { error: "Select an outcome before saving the call." };
  }

  const [customer, rule] = await Promise.all([
    prisma.customer.findUnique({ where: { id: customerId } }),
    prisma.statusRule.findUnique({ where: { key: outcomeKey } }),
  ]);

  if (!customer) return { error: "Customer not found." };
  if (!rule) return { error: "Unknown status." };
  if (customer.blacklisted) {
    return { error: "This customer is on the Do Not Call Again list and cannot be logged." };
  }

  const productIds = formData.getAll("productId") as string[];
  const quantities = formData.getAll("quantity") as string[];
  const newProductNames = formData.getAll("newProductName") as string[];
  const newProductPrices = formData.getAll("newProductPrice") as string[];

  const rowIsValid = (i: number) =>
    productIds[i] !== NEW_PRODUCT_SENTINEL ? Boolean(productIds[i]) : Boolean(newProductNames[i]?.trim());
  const hasOrderItems = outcomeKey === "ORDERED" && productIds.some((_, i) => rowIsValid(i));

  if (outcomeKey === "ORDERED" && !hasOrderItems) {
    return { error: "Add at least one product for an order outcome." };
  }

  const now = new Date();

  // Follow Up lets the agent pin an exact date/time (e.g. "customer said
  // call back Tuesday at 3pm") instead of always using the status's
  // default recontact interval — this becomes both the customer's next
  // contact date and the callback's due date/time, so the agent is
  // reminded at that moment via the Callbacks page.
  let nextContactDate = computeNextContactDate(rule, now);
  if (outcomeKey === "FOLLOW_UP") {
    const followUpAtRaw = formData.get("followUpAt") as string | null;
    if (followUpAtRaw) {
      const followUpAt = new Date(followUpAtRaw);
      if (!Number.isNaN(followUpAt.getTime())) {
        nextContactDate = followUpAt;
      }
    }
  }

  const attemptNumber = customer.attemptCount + 1;

  await prisma.$transaction(async (tx) => {
    let resultingOrderId: string | undefined;

    if (hasOrderItems) {
      const existingIds = productIds.filter((id) => id && id !== NEW_PRODUCT_SENTINEL);
      const existingProducts = await tx.product.findMany({ where: { id: { in: existingIds } } });
      const priceById = new Map(existingProducts.map((p) => [p.id, Number(p.price)]));

      const items: { productId: string; quantity: number; unitPrice: number }[] = [];
      for (let i = 0; i < productIds.length; i++) {
        if (!rowIsValid(i)) continue;
        const quantity = Math.max(1, Number(quantities[i]) || 1);

        if (productIds[i] === NEW_PRODUCT_SENTINEL) {
          // Agent is adding a product that isn't in the catalog yet — create
          // it now so it also shows up in the admin Products dashboard.
          const name = newProductNames[i].trim();
          const unitPrice = Math.max(0, Number(newProductPrices[i]) || 0);
          const newProduct = await tx.product.create({
            data: { name, price: unitPrice, category: "Agent Added" },
          });
          items.push({ productId: newProduct.id, quantity, unitPrice });
        } else {
          const unitPrice = priceById.get(productIds[i]) ?? 0;
          items.push({ productId: productIds[i], quantity, unitPrice });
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
        callingEligible: rule.isCallingEligible,
        blacklisted: rule.isBlacklist,
        lastCallDate: now,
        lastCallOutcome: outcomeKey,
        nextContactDate,
        attemptCount: attemptNumber,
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
      },
    });

    // This call fulfills whatever earlier callback brought the customer up
    // again. Must run before creating the new callback below, or it would
    // immediately close the one we're about to create.
    await tx.callback.updateMany({
      where: { customerId, completed: false },
      data: { completed: true, completedAt: now },
    });

    if (nextContactDate) {
      await tx.callback.create({
        data: {
          customerId,
          agentId: customer.assignedAgentId,
          dueDate: nextContactDate,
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

  const customerId = formData.get("customerId") as string | null;
  const body = (formData.get("body") as string | null)?.trim();

  if (!customerId || !body) {
    return { error: "Note cannot be empty." };
  }

  await prisma.customerNote.create({
    data: { customerId, authorId: session.user.id, body },
  });

  revalidatePath(`/admin/customers/${customerId}`);
  revalidatePath(`/agent/customers/${customerId}`);
}
