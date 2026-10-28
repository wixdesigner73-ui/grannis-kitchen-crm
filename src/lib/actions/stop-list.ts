"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/dal";
import { writeAudit } from "@/lib/audit";
import { addToStopList, clearStopListEntry } from "@/lib/rules/db";
import { isStopReason } from "@/lib/rules/stop-list";
import { STOP_REASON_LABELS } from "@/lib/rules/types";
import { PHONE_ISSUE_LABELS, localFromE164, normalizePhone } from "@/lib/phone";
import { isSwitchOn } from "@/lib/settings/store";
import { idField, textField } from "@/lib/validation";

export type StopListState = { error?: string; success?: string } | undefined;
const OFF: StopListState = { error: "The rules switch is off, so the Stop list screen is not in use." };

// A manager adds a customer to the Stop list by phone number, with a reason and a written note.
export async function addStopListEntryAction(_state: StopListState, formData: FormData): Promise<StopListState> {
  const session = await requirePermission("stoplist.add");
  if (!(await isSwitchOn("RULES_MODE", prisma))) return OFF;

  const rawPhone = formData.get("phone");
  const reason = formData.get("reason");
  const note = textField(formData.get("note"), "Note", { max: 500, required: true });
  if (typeof rawPhone !== "string" || !isStopReason(reason) || !note.ok || (note.value as string).length < 5) {
    return { error: "Type the phone number, choose a reason and write a note (at least 5 characters)." };
  }
  const phone = normalizePhone(rawPhone);
  if (phone.status !== "VALID") return { error: `That phone number cannot be used: ${PHONE_ISSUE_LABELS[phone.issue]}.` };
  const customer = await prisma.customer.findUnique({ where: { phoneE164: phone.e164 }, select: { id: true, name: true } });
  if (!customer) return { error: "No customer has that phone number." };

  const added = await prisma.$transaction(async (tx) => {
    const r = await addToStopList(tx, { customerId: customer.id, reason, note: note.value as string, source: "MANAGER", addedById: session.user.id });
    if (r.created) {
      await writeAudit(tx, { actorId: session.user.id, action: "STOPLIST_ADDED", targetType: "StopListEntry", targetId: r.entryId, after: { customerId: customer.id, reason }, metadata: { source: "MANAGER", note: note.value } });
    }
    return r;
  });
  revalidatePath("/admin/stop-list");
  return { success: added.created ? `${customer.name} added: ${STOP_REASON_LABELS[reason]}.` : `${customer.name} is already on the list for that reason.` };
}

// Takes one entry off the list. Only the Owner or a Manager, with a written note; "stay on the list" is the default.
export async function clearStopListEntryAction(_state: StopListState, formData: FormData): Promise<StopListState> {
  const session = await requirePermission("stoplist.clear");
  if (!(await isSwitchOn("RULES_MODE", prisma))) return OFF;

  const id = idField(formData.get("id"), "Entry");
  const note = textField(formData.get("note"), "Note", { max: 500, required: true });
  if (!id.ok || !note.ok || (note.value as string).length < 5) return { error: "Write why this customer may be contacted again (at least 5 characters)." };

  const entry = await prisma.stopListEntry.findUnique({ where: { id: id.value as string }, include: { customer: { select: { name: true } } } });
  if (!entry || entry.clearedAt) return { error: "This entry was already cleared." };

  const result = await prisma.$transaction(async (tx) => {
    const r = await clearStopListEntry(tx, entry.id, { id: session.user.id }, note.value as string);
    if (r.ok) {
      await writeAudit(tx, {
        actorId: session.user.id, action: "STOPLIST_CLEARED", targetType: "StopListEntry", targetId: entry.id,
        before: { customerId: entry.customerId, reason: entry.reason, addedAt: entry.addedAt }, after: { clearNote: note.value }, metadata: { stillBlocked: r.stillBlocked },
      });
    }
    return r;
  });
  if (!result.ok) return { error: "This entry was already cleared." };
  revalidatePath("/admin/stop-list");
  redirect(`/admin/stop-list?notice=cleared&name=${encodeURIComponent(entry.customer.name)}${result.stillBlocked ? "&still=1" : ""}`);
}

// A wrong number: the manager types the right one. The entry stays until the manager clears it (a separate decision).
export async function fixWrongNumberAction(_state: StopListState, formData: FormData): Promise<StopListState> {
  const session = await requirePermission("customers.fixPhones");
  if (!(await isSwitchOn("RULES_MODE", prisma))) return OFF;

  const id = idField(formData.get("customerId"), "Customer");
  const rawPhone = formData.get("phone");
  if (!id.ok || typeof rawPhone !== "string") return { error: "Type the corrected phone number." };
  const phone = normalizePhone(rawPhone);
  if (phone.status !== "VALID") return { error: `That number cannot be used: ${PHONE_ISSUE_LABELS[phone.issue]}.` };
  const local = localFromE164(phone.e164)!;

  const customer = await prisma.customer.findUnique({ where: { id: id.value as string }, select: { id: true, name: true, phone: true, phoneE164: true } });
  if (!customer) return { error: "Customer not found." };
  const clash = await prisma.customer.findFirst({ where: { id: { not: customer.id }, OR: [{ phoneE164: phone.e164 }, { phone: local }] }, select: { name: true } });
  if (clash) return { error: `That number already belongs to another customer (${clash.name}).` };

  await prisma.$transaction(async (tx) => {
    await tx.customer.update({ where: { id: customer.id }, data: { phone: local, phoneE164: phone.e164, phoneStatus: "VALID", phoneIssue: null } });
    await writeAudit(tx, { actorId: session.user.id, action: "CUSTOMER_PHONE_CORRECTED", targetType: "Customer", targetId: customer.id, before: { phone: customer.phone, phoneE164: customer.phoneE164 }, after: { phone: local, phoneE164: phone.e164 }, metadata: { from: "stop-list" } });
  });
  revalidatePath("/admin/stop-list");
  return { success: `${customer.name}'s number is now ${local}. Clear the entry when you are ready for them to be contacted.` };
}
