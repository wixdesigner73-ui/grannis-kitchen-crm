"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/dal";
import { DEFAULT_SEGMENT_THRESHOLDS } from "@/lib/scoring";
import { keyField, wholeNumberField } from "@/lib/validation";

export type ActionState = { error?: string; success?: string } | undefined;

export async function updateStatusRule(_state: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireRole("ADMIN");

  const keyResult = keyField(formData.get("key"), "Status");
  if (!keyResult.ok) return { error: keyResult.error };
  const key = keyResult.value;
  // Blank means "no automatic recontact"; otherwise whole days from 0 to 3650.
  const recontactResult = wholeNumberField(formData.get("recontactDays"), "Recontact days", 0, 3650);
  if (!recontactResult.ok) return { error: recontactResult.error };
  const recontactDays = recontactResult.value;
  const isCallingEligible = formData.get("isCallingEligible") === "on";
  const isBlacklist = formData.get("isBlacklist") === "on";

  if (!(await prisma.statusRule.findUnique({ where: { key }, select: { key: true } }))) {
    return { error: "Unknown status." };
  }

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

  const result = wholeNumberField(formData.get("value"), "Daily lead target", 1, 1000, { required: true });
  if (!result.ok) return { error: result.error };
  const value = result.value as number;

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

// Allowed range per segment threshold (whole numbers).
const THRESHOLD_LIMITS: Record<keyof typeof DEFAULT_SEGMENT_THRESHOLDS, [number, number]> = {
  vipMinOrders: [1, 1000],
  vipMinLifetimeValue: [0, 1_000_000_000],
  loyalMinOrders: [1, 1000],
  regularMinOrders: [1, 1000],
  developingMinOrders: [1, 1000],
  dormantMinDays: [1, 3650],
  lostMinDays: [1, 3650],
  atRiskBufferDays: [0, 365],
};

export async function updateSegmentThresholds(_state: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireRole("ADMIN");

  const value: Record<string, number> = {};
  for (const field of Object.keys(DEFAULT_SEGMENT_THRESHOLDS) as (keyof typeof DEFAULT_SEGMENT_THRESHOLDS)[]) {
    const [min, max] = THRESHOLD_LIMITS[field];
    const result = wholeNumberField(formData.get(field), field, min, max);
    if (!result.ok) return { error: result.error };
    if (result.value !== null) value[field] = result.value;
  }

  const merged = { ...DEFAULT_SEGMENT_THRESHOLDS, ...value };
  if (merged.lostMinDays <= merged.dormantMinDays) {
    return { error: "“Lost” must start later than “Dormant” (lostMinDays must be larger than dormantMinDays)." };
  }

  await prisma.setting.upsert({
    where: { key: "SEGMENT_THRESHOLDS" },
    update: { value: merged },
    create: { key: "SEGMENT_THRESHOLDS", value: merged },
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
