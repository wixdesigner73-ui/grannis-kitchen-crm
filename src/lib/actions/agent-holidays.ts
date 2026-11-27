"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/dal";
import { writeAudit } from "@/lib/audit";
import { addCalendarDays, dateKeyToDbDate, isValidDateKey, todayDateKey } from "@/lib/time";
import { idField, textField } from "@/lib/validation";

export type HolidayState = { error?: string; success?: string } | undefined;

const MAX_DAYS_AHEAD = 800;

// A holiday on the AGENTS' calendar (Owner and Manager). The automatic daily assignment skips that day; the Run now button still works
// (a person decides). Whole days only: a holiday or a day off for everybody. Audited like the WhatsApp calendar's entries.
export async function addAgentHoliday(_state: HolidayState, formData: FormData): Promise<HolidayState> {
  const session = await requirePermission("calendar.edit");
  const date = String(formData.get("date") ?? "");
  const label = textField(formData.get("label"), "Name", { max: 100, required: true });
  if (!isValidDateKey(date)) return { error: "Choose the date." };
  if (!label.ok) return { error: label.error };
  const today = todayDateKey();
  if (date < today) return { error: "That date is in the past. Choose today or a later day." };
  if (date > addCalendarDays(today, MAX_DAYS_AHEAD)) return { error: "That date is too far ahead." };

  const result = await prisma.$transaction(async (tx) => {
    const dbDate = dateKeyToDbDate(date);
    const existing = await tx.calendarClosure.findFirst({ where: { scope: "AGENTS", userId: null, date: dbDate, kind: { in: ["HOLIDAY", "DAY_OFF", "LEAVE"] } } });
    if (existing) return { duplicate: true as const };
    const created = await tx.calendarClosure.create({
      data: { scope: "AGENTS", userId: null, date: dbDate, kind: "HOLIDAY", label: label.value as string, createdById: session.user.id },
    });
    await writeAudit(tx, { actorId: session.user.id, action: "CALENDAR_CLOSURE_ADDED", targetType: "CalendarClosure", targetId: created.id, after: { scope: "AGENTS", date, kind: "HOLIDAY", label: label.value } });
    return { duplicate: false as const };
  });
  if (result.duplicate) return { error: "That day is already a holiday." };
  revalidatePath("/admin/assignments/holidays");
  revalidatePath("/admin");
  return { success: `${date} added. The automatic assignment will skip that day.` };
}

export async function removeAgentHoliday(_state: HolidayState, formData: FormData): Promise<HolidayState> {
  const session = await requirePermission("calendar.edit");
  const id = idField(formData.get("id"), "Entry");
  if (!id.ok) return { error: id.error };
  const removed = await prisma.$transaction(async (tx) => {
    const row = await tx.calendarClosure.findUnique({ where: { id: id.value as string } });
    // only a whole-group entry of the AGENTS calendar can be removed here (never the WhatsApp operator's or one person's)
    if (!row || row.scope !== "AGENTS" || row.userId) return false;
    await tx.calendarClosure.delete({ where: { id: row.id } });
    await writeAudit(tx, { actorId: session.user.id, action: "CALENDAR_CLOSURE_REMOVED", targetType: "CalendarClosure", targetId: row.id, before: { scope: row.scope, date: row.date, kind: row.kind, label: row.label } });
    return true;
  });
  if (!removed) return { error: "That entry was not found." };
  revalidatePath("/admin/assignments/holidays");
  revalidatePath("/admin");
  return { success: "Removed." };
}
