"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/dal";
import { DEFAULT_SEGMENT_THRESHOLDS } from "@/lib/scoring";

export type ActionState = { error?: string; success?: string } | undefined;

export async function updateStatusRule(_state: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireRole("ADMIN");

  const key = formData.get("key") as string;
  const recontactDaysRaw = formData.get("recontactDays") as string;
  const recontactDays = recontactDaysRaw === "" ? null : Math.max(0, Number(recontactDaysRaw));
  const isCallingEligible = formData.get("isCallingEligible") === "on";
  const isBlacklist = formData.get("isBlacklist") === "on";

  await prisma.statusRule.update({
    where: { key },
    data: { recontactDays, isCallingEligible, isBlacklist },
  });

  await prisma.auditLog.create({
    data: {
      actorId: session.user.id,
      action: "UPDATE_STATUS_RULE",
      targetType: "StatusRule",
      targetId: key,
      metadata: { recontactDays, isCallingEligible, isBlacklist },
    },
  });

  revalidatePath("/admin/settings");
  return { success: `Updated ${key}.` };
}

export async function updateDailyLeadTarget(_state: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireRole("ADMIN");

  const value = Math.max(1, Number(formData.get("value")));

  await prisma.setting.upsert({
    where: { key: "DAILY_LEAD_TARGET_PER_AGENT" },
    update: { value },
    create: { key: "DAILY_LEAD_TARGET_PER_AGENT", value },
  });

  await prisma.auditLog.create({
    data: {
      actorId: session.user.id,
      action: "UPDATE_SETTING",
      targetType: "Setting",
      targetId: "DAILY_LEAD_TARGET_PER_AGENT",
      metadata: { value },
    },
  });

  revalidatePath("/admin/settings");
  return { success: "Daily lead target updated." };
}

export async function updateSegmentThresholds(_state: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireRole("ADMIN");

  const value: Record<string, number> = {};
  for (const field of Object.keys(DEFAULT_SEGMENT_THRESHOLDS)) {
    const raw = formData.get(field);
    if (raw !== null && raw !== "") value[field] = Number(raw);
  }

  await prisma.setting.upsert({
    where: { key: "SEGMENT_THRESHOLDS" },
    update: { value: { ...DEFAULT_SEGMENT_THRESHOLDS, ...value } },
    create: { key: "SEGMENT_THRESHOLDS", value: { ...DEFAULT_SEGMENT_THRESHOLDS, ...value } },
  });

  await prisma.auditLog.create({
    data: {
      actorId: session.user.id,
      action: "UPDATE_SETTING",
      targetType: "Setting",
      targetId: "SEGMENT_THRESHOLDS",
      metadata: value,
    },
  });

  revalidatePath("/admin/settings");
  return { success: "Segment thresholds updated. Recalculate scores to apply them to existing customers." };
}
