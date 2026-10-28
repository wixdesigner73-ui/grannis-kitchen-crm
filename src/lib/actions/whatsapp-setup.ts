"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/dal";
import { writeAudit } from "@/lib/audit";
import { normalizePhone } from "@/lib/phone";
import { setSetting } from "@/lib/settings/store";
import { dateKeyToDbDate, isValidDateKey } from "@/lib/time";
import { idField, textField } from "@/lib/validation";
import { minutesToTime, scheduleKeyFor, timeToMinutes } from "@/lib/whatsapp/calendar-data";
import { exclusionKey, planExclusions, type ExclusionPlan } from "@/lib/whatsapp/exclusions";
import { readPhoneFile } from "@/lib/whatsapp/read-phone-file";

export type SetupState = { error?: string; success?: string } | undefined;

// ---- file layout (the columns of the daily file) -------------------------------------------------------------

export async function saveLayoutAction(_state: SetupState, formData: FormData): Promise<SetupState> {
  const session = await requirePermission("settings.rules");
  const raw = formData.get("layout");
  if (typeof raw !== "string" || raw.length > 20_000) return { error: "The layout could not be read." };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { error: "The layout could not be read." };
  }
  const result = await prisma.$transaction((tx) => setSetting("WHATSAPP_FILE_LAYOUT", parsed, { id: session.user.id }, tx, { auditAction: "WHATSAPP_LAYOUT_CHANGED" }));
  if (!result.ok) return { error: result.error };
  revalidatePath("/admin/whatsapp");
  return { success: result.changed ? "Saved. New files use this layout; files already made keep theirs." : "Nothing changed." };
}

// ---- the operator's calendar ------------------------------------------------------------------------------------

export async function saveWeeklyHoursAction(_state: SetupState, formData: FormData): Promise<SetupState> {
  const session = await requirePermission("calendar.edit");
  const rows: { weekday: number; isWorking: boolean; startMinute: number; endMinute: number }[] = [];
  for (let weekday = 0; weekday < 7; weekday++) {
    const isWorking = formData.get(`working_${weekday}`) === "on";
    const start = timeToMinutes(String(formData.get(`start_${weekday}`) ?? ""));
    const end = timeToMinutes(String(formData.get(`end_${weekday}`) ?? ""));
    if (isWorking && (start === null || end === null || start >= end)) return { error: "Each working day needs a start time that is before its end time (for example 09:00 and 18:00)." };
    rows.push({ weekday, isWorking, startMinute: isWorking ? start! : 0, endMinute: isWorking ? end! : 0 });
  }
  await prisma.$transaction(async (tx) => {
    const before = await tx.dutySchedule.findMany({ where: { scope: "WHATSAPP" }, select: { weekday: true, isWorking: true, startMinute: true, endMinute: true }, orderBy: { weekday: "asc" } });
    for (const r of rows) {
      const scheduleKey = scheduleKeyFor("WHATSAPP", null, r.weekday);
      await tx.dutySchedule.upsert({
        where: { scheduleKey },
        update: { isWorking: r.isWorking, startMinute: r.startMinute, endMinute: r.endMinute, updatedById: session.user.id },
        create: { scheduleKey, scope: "WHATSAPP", userId: null, weekday: r.weekday, isWorking: r.isWorking, startMinute: r.startMinute, endMinute: r.endMinute, updatedById: session.user.id },
      });
    }
    await writeAudit(tx, { actorId: session.user.id, action: "CALENDAR_WEEK_CHANGED", targetType: "DutySchedule", targetId: "WHATSAPP", before: before.length ? before : "default (every day, 09:00 to 18:00)", after: rows.map((r) => ({ ...r, start: minutesToTime(r.startMinute), end: minutesToTime(r.endMinute) })) });
  });
  revalidatePath("/admin/whatsapp");
  return { success: "Working days and hours saved." };
}

export async function addClosureAction(_state: SetupState, formData: FormData): Promise<SetupState> {
  const session = await requirePermission("calendar.edit");
  const date = String(formData.get("date") ?? "");
  const kind = String(formData.get("kind") ?? "");
  const label = textField(formData.get("label"), "Label", { max: 100, required: false });
  if (!isValidDateKey(date)) return { error: "Choose the date." };
  if (kind !== "HOLIDAY" && kind !== "LEAVE" && kind !== "DAY_OFF" && kind !== "SHORT_SHIFT") return { error: "Choose what kind of day it is." };
  if (!label.ok) return { error: label.error };
  let startMinute: number | null = null;
  let endMinute: number | null = null;
  if (kind === "SHORT_SHIFT") {
    startMinute = timeToMinutes(String(formData.get("start") ?? ""));
    endMinute = timeToMinutes(String(formData.get("end") ?? ""));
    if (startMinute === null || endMinute === null || startMinute >= endMinute) return { error: "A short day needs a start time before its end time." };
  }
  await prisma.$transaction(async (tx) => {
    const created = await tx.calendarClosure.create({
      data: { scope: "WHATSAPP", userId: null, date: dateKeyToDbDate(date), kind, startMinute, endMinute, label: (label.value as string | null) || null, createdById: session.user.id },
    });
    await writeAudit(tx, { actorId: session.user.id, action: "CALENDAR_CLOSURE_ADDED", targetType: "CalendarClosure", targetId: created.id, after: { scope: "WHATSAPP", date, kind, startMinute, endMinute, label: label.value } });
  });
  revalidatePath("/admin/whatsapp");
  return { success: "Added to the calendar." };
}

export async function removeClosureAction(_state: SetupState, formData: FormData): Promise<SetupState> {
  const session = await requirePermission("calendar.edit");
  const id = idField(formData.get("id"), "Entry");
  if (!id.ok) return { error: id.error };
  const removed = await prisma.$transaction(async (tx) => {
    const row = await tx.calendarClosure.findUnique({ where: { id: id.value as string } });
    if (!row || row.scope !== "WHATSAPP") return false;
    await tx.calendarClosure.delete({ where: { id: row.id } });
    await writeAudit(tx, { actorId: session.user.id, action: "CALENDAR_CLOSURE_REMOVED", targetType: "CalendarClosure", targetId: row.id, before: { scope: row.scope, date: row.date, kind: row.kind, label: row.label } });
    return true;
  });
  revalidatePath("/admin/whatsapp");
  return removed ? { success: "Removed from the calendar." } : { error: "That entry was not found." };
}

// ---- regular-customer lists that are never messaged (stopgap until ownership, T12) -------------------------------

export type ExclusionPreview = {
  filename: string;
  sha256: string;
  total: number;
  willAdd: number;
  already: number;
  unmatched: number;
  invalid: number;
  duplicatesInFile: number;
  unmatchedSample: string[];
  invalidSample: { raw: string; issue: string }[];
  alreadyUploaded: { at: string; undone: boolean } | null;
};
export type ExclusionPreviewState = { error?: string; preview?: ExclusionPreview } | undefined;

async function planFromFile(file: unknown): Promise<{ ok: false; error: string } | { ok: true; filename: string; sha256: string; plan: ExclusionPlan }> {
  const read = await readPhoneFile(file);
  if (!read.ok) return read;
  const e164s = new Set<string>();
  for (const v of read.values) {
    const p = normalizePhone(v);
    if (p.status === "VALID") e164s.add(p.e164);
  }
  const byPhone = new Map<string, string>();
  const list = [...e164s];
  for (let i = 0; i < list.length; i += 1000) {
    const rows = await prisma.customer.findMany({ where: { phoneE164: { in: list.slice(i, i + 1000) } }, select: { id: true, phoneE164: true } });
    for (const r of rows) if (r.phoneE164) byPhone.set(r.phoneE164, r.id);
  }
  const already = new Set((await prisma.whatsappExclusion.findMany({ where: { removedAt: null }, select: { customerId: true } })).map((e) => e.customerId));
  return { ok: true, filename: read.filename, sha256: read.sha256, plan: planExclusions(read.values, byPhone, already) };
}

// Step 1: shows what the upload would do. Nothing is saved.
export async function previewExclusionsAction(formData: FormData): Promise<ExclusionPreviewState> {
  await requirePermission("whatsapp.exclusions");
  const r = await planFromFile(formData.get("file"));
  if (!r.ok) return { error: r.error };
  const prior = await prisma.whatsappExclusionUpload.findUnique({ where: { sha256: r.sha256 }, select: { uploadedAt: true, undoneAt: true } });
  const { plan } = r;
  return {
    preview: {
      filename: r.filename,
      sha256: r.sha256,
      total: plan.total,
      willAdd: plan.matched.length,
      already: plan.already,
      unmatched: plan.unmatched.length,
      invalid: plan.invalid.length,
      duplicatesInFile: plan.duplicatesInFile,
      unmatchedSample: plan.unmatched.slice(0, 10),
      invalidSample: plan.invalid.slice(0, 10),
      alreadyUploaded: prior ? { at: prior.uploadedAt.toISOString(), undone: !!prior.undoneAt } : null,
    },
  };
}

// Step 2: the manager confirms. The file is read again and must be the one that was previewed.
export async function confirmExclusionsAction(formData: FormData): Promise<SetupState> {
  const session = await requirePermission("whatsapp.exclusions");
  const label = textField(formData.get("label"), "Label", { max: 80, required: true });
  if (!label.ok || (label.value as string).length < 3) return { error: "Give the list a name, for example the agent's name (at least 3 characters)." };
  const expected = formData.get("expectedSha256");
  const r = await planFromFile(formData.get("file"));
  if (!r.ok) return { error: r.error };
  if (r.sha256 !== expected) return { error: "This is not the file that was previewed. Preview it again." };

  const prior = await prisma.whatsappExclusionUpload.findUnique({ where: { sha256: r.sha256 }, select: { id: true } });
  if (prior) return { error: "This exact file was uploaded before. Nothing was changed." };

  const { plan } = r;
  const added = await prisma.$transaction(async (tx) => {
    const upload = await tx.whatsappExclusionUpload.create({
      data: {
        label: label.value as string,
        filename: r.filename,
        sha256: r.sha256,
        uploadedById: session.user.id,
        rowCount: plan.total,
        matchedCount: plan.matched.length + plan.already,
        unmatchedCount: plan.unmatched.length,
        invalidCount: plan.invalid.length,
        alreadyCount: plan.already,
        addedCount: 0,
        summary: { duplicatesInFile: plan.duplicatesInFile, unmatchedSample: plan.unmatched.slice(0, 20), invalidSample: plan.invalid.slice(0, 20) },
      },
    });
    const created = await tx.whatsappExclusion.createMany({
      data: plan.matched.map((m) => ({ customerId: m.customerId, uploadId: upload.id, phoneE164: m.phoneE164, label: label.value as string, addedById: session.user.id, activeKey: exclusionKey(m.customerId) })),
      skipDuplicates: true,
    });
    await tx.whatsappExclusionUpload.update({ where: { id: upload.id }, data: { addedCount: created.count } });
    await writeAudit(tx, { actorId: session.user.id, action: "WHATSAPP_EXCLUSIONS_UPLOADED", targetType: "WhatsappExclusionUpload", targetId: upload.id, after: { label: label.value, filename: r.filename, rows: plan.total, added: created.count, already: plan.already, unmatched: plan.unmatched.length, invalid: plan.invalid.length } });
    return created.count;
  }, { timeout: 60_000 });
  revalidatePath("/admin/whatsapp/exclusions");
  return { success: `Saved “${label.value}”: ${added} customers will no longer be messaged on WhatsApp.` };
}

// Undo a whole upload: every customer it added goes back to normal.
export async function undoExclusionUploadAction(_state: SetupState, formData: FormData): Promise<SetupState> {
  const session = await requirePermission("whatsapp.exclusions");
  const id = idField(formData.get("uploadId"), "Upload");
  if (!id.ok) return { error: id.error };
  const result = await prisma.$transaction(async (tx) => {
    const upload = await tx.whatsappExclusionUpload.findUnique({ where: { id: id.value as string } });
    if (!upload || upload.undoneAt) return null;
    const now = new Date();
    const removed = await tx.whatsappExclusion.updateMany({ where: { uploadId: upload.id, removedAt: null }, data: { removedAt: now, removedById: session.user.id, removeNote: "the whole upload was undone", activeKey: null } });
    await tx.whatsappExclusionUpload.update({ where: { id: upload.id }, data: { undoneAt: now, undoneById: session.user.id } });
    await writeAudit(tx, { actorId: session.user.id, action: "WHATSAPP_EXCLUSIONS_UNDONE", targetType: "WhatsappExclusionUpload", targetId: upload.id, before: { label: upload.label, addedCount: upload.addedCount }, after: { released: removed.count } });
    return removed.count;
  });
  revalidatePath("/admin/whatsapp/exclusions");
  if (result === null) return { error: "That upload was already undone." };
  redirect(`/admin/whatsapp/exclusions?notice=undone&n=${result}`);
}

// Take one customer off the list, with a written note.
export async function removeExclusionAction(_state: SetupState, formData: FormData): Promise<SetupState> {
  const session = await requirePermission("whatsapp.exclusions");
  const id = idField(formData.get("id"), "Entry");
  const note = textField(formData.get("note"), "Note", { max: 300, required: true });
  if (!id.ok || !note.ok || (note.value as string).length < 5) return { error: "Write why this customer can be messaged again (at least 5 characters)." };
  const result = await prisma.$transaction(async (tx) => {
    const row = await tx.whatsappExclusion.findUnique({ where: { id: id.value as string } });
    if (!row || row.removedAt) return false;
    await tx.whatsappExclusion.update({ where: { id: row.id }, data: { removedAt: new Date(), removedById: session.user.id, removeNote: note.value as string, activeKey: null } });
    await writeAudit(tx, { actorId: session.user.id, action: "WHATSAPP_EXCLUSION_REMOVED", targetType: "WhatsappExclusion", targetId: row.id, before: { customerId: row.customerId, label: row.label }, after: { note: note.value } });
    return true;
  });
  revalidatePath("/admin/whatsapp/exclusions");
  if (!result) return { error: "That entry was already removed." };
  redirect("/admin/whatsapp/exclusions?notice=removed");
}
