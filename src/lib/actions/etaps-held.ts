"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/dal";
import { writeAudit } from "@/lib/audit";
import { resolveHeldRows } from "@/lib/etaps/resolve-held";
import { isMappableState, mapStatusWord } from "@/lib/etaps/status-words";
import { PHONE_ISSUE_LABELS, normalizePhone } from "@/lib/phone";
import { isSwitchOn } from "@/lib/settings/store";
import { idField, textField } from "@/lib/validation";

export type HeldActionState = { error?: string; success?: string } | undefined;

const ROLES = ["WEBSITE", "CALL_AGENT", "CSR", "WHATSAPP_OPERATOR", "OTHER", "IGNORED"] as const;
const OFF: HeldActionState = { error: "The ledger switch is off, so this screen is not in use." };

// Says who an etaps "Created By" name is. The held orders that were waiting for this answer are checked again
// straight away. Orders that were already saved keep the channel they were saved with.
export async function mapEtapsUser(_state: HeldActionState, formData: FormData): Promise<HeldActionState> {
  const session = await requirePermission("etapsUsers.map");
  if (!(await isSwitchOn("LEDGER_MODE", prisma))) return OFF;

  const username = textField(formData.get("username"), "Name", { max: 100, required: true });
  const role = formData.get("role");
  if (!username.ok || typeof role !== "string" || !(ROLES as readonly string[]).includes(role)) return { error: "Choose a role for this name." };

  const existing = await prisma.etapsUser.findUnique({ where: { username: username.value as string } });
  if (!existing) return { error: "That name is not in the list." };
  const now = new Date();
  await prisma.etapsUser.update({ where: { username: existing.username }, data: { etapsRole: role as (typeof ROLES)[number], mappedById: session.user.id, mappedAt: now } });
  const resolved = await resolveHeldRows(prisma, { where: { reason: { startsWith: "UNKNOWN_SOURCE" } }, now });
  await writeAudit(prisma, {
    actorId: session.user.id, action: "ETAPS_USER_MAPPED", targetType: "EtapsUser", targetId: existing.username,
    before: { role: existing.etapsRole }, after: { role }, metadata: { displayName: existing.displayName, ordersCreated: resolved.created, stillHeld: resolved.stillHeld },
  });
  revalidatePath("/admin/uploads/held");
  revalidatePath("/admin/uploads");
  // the row leaves the "not assigned" list, so the answer is shown at the top of the page instead
  redirect(`/admin/uploads/held?notice=role&name=${encodeURIComponent(existing.displayName)}&created=${resolved.created}&still=${resolved.stillHeld}`);
}

// Maps an etaps status word the CRM did not know. Orders waiting on that word get their state and their customers'
// totals are recalculated.
export async function mapStatusWordAction(_state: HeldActionState, formData: FormData): Promise<HeldActionState> {
  const session = await requirePermission("mappings.manage");
  if (!(await isSwitchOn("LEDGER_MODE", prisma))) return OFF;

  const word = textField(formData.get("word"), "Status word", { max: 60, required: true });
  const state = formData.get("state");
  if (!word.ok || !isMappableState(state)) return { error: "Choose what this status word means." };

  const result = await prisma.$transaction(
    async (tx) => {
      const r = await mapStatusWord(tx, word.value as string, state, null);
      await writeAudit(tx, {
        actorId: session.user.id, action: "STATUS_WORD_MAPPED", targetType: "OrderStatusMap", targetId: r.word,
        before: { state: r.before }, after: { state }, metadata: { ordersUpdated: r.ordersUpdated, customersRecalculated: r.customersRecalculated },
      });
      return r;
    },
    { timeout: 120_000, maxWait: 20_000 }
  );
  revalidatePath("/admin/uploads/held");
  redirect(`/admin/uploads/held?notice=word&word=${encodeURIComponent(result.word)}&state=${state}&updated=${result.ordersUpdated}`);
}

// Corrects the phone number of a held order. The number must pass the normal phone rule; then the order is created.
export async function fixHeldPhone(_state: HeldActionState, formData: FormData): Promise<HeldActionState> {
  const session = await requirePermission("customers.fixPhones");
  if (!(await isSwitchOn("LEDGER_MODE", prisma))) return OFF;

  const id = idField(formData.get("id"), "Held order");
  const rawPhone = formData.get("phone");
  if (!id.ok || typeof rawPhone !== "string" || rawPhone.trim() === "") return { error: "Type the corrected phone number." };
  const phone = normalizePhone(rawPhone);
  if (phone.status !== "VALID") return { error: `That number cannot be used: ${PHONE_ISSUE_LABELS[phone.issue]}.` };

  const held = await prisma.heldOrderRow.findUnique({ where: { id: id.value as string }, select: { id: true, invoiceNo: true, phoneRaw: true, resolvedAt: true, reason: true } });
  if (!held || held.resolvedAt) return { error: "This row was already handled." };
  const resolved = await resolveHeldRows(prisma, { where: { id: held.id }, phoneOverride: rawPhone, now: new Date() });
  if (resolved.created === 0 && resolved.alreadyInCrm === 0) {
    return { error: "The order could not be created with that number (for example the number belongs to a different customer, or the order still has an unknown source)." };
  }
  await writeAudit(prisma, {
    actorId: session.user.id, action: "HELD_ROW_PHONE_FIXED", targetType: "HeldOrderRow", targetId: held.id,
    before: { phone: held.phoneRaw }, after: { phone: phone.e164 }, metadata: { invoiceNo: held.invoiceNo, created: resolved.created, alreadyInCrm: resolved.alreadyInCrm },
  });
  revalidatePath("/admin/uploads/held");
  redirect(`/admin/uploads/held?notice=${resolved.created > 0 ? "phone" : "exists"}&invoice=${encodeURIComponent(held.invoiceNo ?? "")}`);
}

// Closes a held row without creating an order. A written reason is required and kept in the audit log.
export async function ignoreHeldRow(_state: HeldActionState, formData: FormData): Promise<HeldActionState> {
  const session = await requirePermission("mappings.manage");
  if (!(await isSwitchOn("LEDGER_MODE", prisma))) return OFF;

  const id = idField(formData.get("id"), "Held order");
  const note = textField(formData.get("note"), "Reason", { max: 300, required: true });
  if (!id.ok || !note.ok || (note.value as string).length < 5) return { error: "Write why this row is being ignored (at least 5 characters)." };

  const held = await prisma.heldOrderRow.findUnique({ where: { id: id.value as string }, select: { id: true, invoiceNo: true, reason: true, resolvedAt: true } });
  if (!held || held.resolvedAt) return { error: "This row was already handled." };
  await prisma.$transaction(async (tx) => {
    await tx.heldOrderRow.update({ where: { id: held.id }, data: { resolvedAt: new Date() } });
    await writeAudit(tx, { actorId: session.user.id, action: "HELD_ROW_IGNORED", targetType: "HeldOrderRow", targetId: held.id, metadata: { invoiceNo: held.invoiceNo, reason: held.reason, note: note.value } });
  });
  revalidatePath("/admin/uploads/held");
  redirect(`/admin/uploads/held?notice=ignored&invoice=${encodeURIComponent(held.invoiceNo ?? "")}`);
}
