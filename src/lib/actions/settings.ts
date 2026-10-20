"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/dal";
import { writeAudit } from "@/lib/audit";
import { DEFAULT_SEGMENT_THRESHOLDS } from "@/lib/scoring";
import { setSetting } from "@/lib/settings/store";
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

  const before = await prisma.statusRule.findUnique({
    where: { key },
    select: { recontactDays: true, isCallingEligible: true, isBlacklist: true },
  });
  if (!before) return { error: "Unknown status." };

  await prisma.statusRule.update({
    where: { key },
    data: { recontactDays, isCallingEligible, isBlacklist },
  });

  await writeAudit(prisma, {
    actorId: session.user.id,
    action: "UPDATE_STATUS_RULE",
    targetType: "StatusRule",
    targetId: key,
    before,
    after: { recontactDays, isCallingEligible, isBlacklist },
    metadata: { recontactDays, isCallingEligible, isBlacklist },
  });

  revalidatePath("/admin/settings");
  return { success: `Updated ${key}.` };
}

// The two settings below are defined in the settings registry
// (src/lib/settings/registry.ts); it validates the value and the audit entry holds
// the old and the new value.
export async function updateDailyLeadTarget(_state: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireRole("ADMIN");

  const result = await setSetting("DAILY_LEAD_TARGET_PER_AGENT", formData.get("value"), session.user, prisma, { auditAction: "UPDATE_SETTING" });
  if (!result.ok) return { error: result.error };

  revalidatePath("/admin/settings");
  return { success: "Daily lead target updated." };
}

export async function updateSegmentThresholds(_state: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireRole("ADMIN");

  // A blank field falls back to the default, as before.
  const raw: Record<string, FormDataEntryValue> = {};
  for (const field of Object.keys(DEFAULT_SEGMENT_THRESHOLDS)) {
    const value = formData.get(field);
    if (value !== null && value !== "") raw[field] = value;
  }

  const result = await setSetting("SEGMENT_THRESHOLDS", raw, session.user, prisma, { auditAction: "UPDATE_SETTING" });
  if (!result.ok) return { error: result.error };

  revalidatePath("/admin/settings");
  return { success: "Segment thresholds updated. Recalculate scores to apply them to existing customers." };
}
