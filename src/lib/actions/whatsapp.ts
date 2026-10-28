"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/dal";
import { writeAudit } from "@/lib/audit";
import { isSwitchOn } from "@/lib/settings/store";
import { idField, textField } from "@/lib/validation";
import { cancelBatch, generateBatch, markBatchSent, removeBatchItem } from "@/lib/whatsapp/db";

export type WhatsappState = { error?: string; success?: string } | undefined;
const OFF: WhatsappState = { error: "The WhatsApp switch is off. The Owner turns it on in Settings when the module is ready." };

// "Make today's file": picks the customers, saves the batch (nothing is downloaded yet).
export async function generateTodaysFileAction(): Promise<WhatsappState> {
  const session = await requirePermission("whatsapp.generateFile");
  if (!(await isSwitchOn("WHATSAPP_MODE", prisma))) return OFF;

  const now = new Date();
  const result = await prisma.$transaction(async (tx) => {
    const r = await generateBatch(tx, now, session.user.id);
    if (r.ok) {
      await writeAudit(tx, { actorId: session.user.id, action: "WHATSAPP_FILE_GENERATED", targetType: "WhatsappBatch", targetId: r.batchId, after: r.plan });
    }
    return r;
  }, { timeout: 120_000, maxWait: 10_000 });
  if (!result.ok) return { error: result.error };
  revalidatePath("/whatsapp");
  redirect(`/whatsapp/batches/${result.batchId}`);
}

// The operator confirms the file was sent. This locks the batch and starts the credit window.
export async function markBatchSentAction(_state: WhatsappState, formData: FormData): Promise<WhatsappState> {
  const session = await requirePermission("whatsapp.markSent");
  if (!(await isSwitchOn("WHATSAPP_MODE", prisma))) return OFF;
  const id = idField(formData.get("batchId"), "File");
  if (!id.ok) return { error: id.error };

  const result = await prisma.$transaction(async (tx) => {
    const r = await markBatchSent(tx, id.value as string, session.user.id, new Date());
    if (r.ok) await writeAudit(tx, { actorId: session.user.id, action: "WHATSAPP_BATCH_SENT", targetType: "WhatsappBatch", targetId: id.value as string, after: { sentCount: r.sentCount } });
    return r;
  });
  if (!result.ok) return { error: result.error };
  revalidatePath("/whatsapp");
  redirect(`/whatsapp/batches/${id.value}?notice=sent&n=${result.sentCount}`);
}

// A file that was never sent can be thrown away (with a note) and made again. The customers go back into the pool.
export async function cancelBatchAction(_state: WhatsappState, formData: FormData): Promise<WhatsappState> {
  const session = await requirePermission("whatsapp.generateFile");
  if (!(await isSwitchOn("WHATSAPP_MODE", prisma))) return OFF;
  const id = idField(formData.get("batchId"), "File");
  const note = textField(formData.get("note"), "Note", { max: 300, required: true });
  if (!id.ok || !note.ok || (note.value as string).length < 5) return { error: "Write why the file is cancelled (at least 5 characters)." };

  const result = await prisma.$transaction(async (tx) => {
    const r = await cancelBatch(tx, id.value as string, session.user.id, note.value as string, new Date());
    if (r.ok) await writeAudit(tx, { actorId: session.user.id, action: "WHATSAPP_BATCH_CANCELLED", targetType: "WhatsappBatch", targetId: id.value as string, after: { note: note.value } });
    return r;
  });
  if (!result.ok) return { error: result.error };
  revalidatePath("/whatsapp");
  redirect("/whatsapp?notice=cancelled");
}

// Takes one customer out of a file before it is sent (for example someone the operator knows should not be messaged).
export async function removeBatchItemAction(_state: WhatsappState, formData: FormData): Promise<WhatsappState> {
  const session = await requirePermission("whatsapp.generateFile");
  if (!(await isSwitchOn("WHATSAPP_MODE", prisma))) return OFF;
  const id = idField(formData.get("itemId"), "Row");
  const reason = textField(formData.get("reason"), "Reason", { max: 300, required: true });
  if (!id.ok || !reason.ok || (reason.value as string).length < 3) return { error: "Write why this customer is taken out (at least 3 characters)." };

  const result = await prisma.$transaction(async (tx) => {
    const r = await removeBatchItem(tx, id.value as string, session.user.id, reason.value as string, new Date());
    if (r.ok) await writeAudit(tx, { actorId: session.user.id, action: "WHATSAPP_ROW_REMOVED", targetType: "WhatsappBatch", targetId: r.batchId, after: { customerId: r.customerId, reason: reason.value } });
    return r;
  });
  if (!result.ok) return { error: result.error };
  revalidatePath(`/whatsapp/batches/${result.batchId}`);
  return { success: "Taken out of the file." };
}
