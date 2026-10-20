"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/dal";
import { firstFailure, idField, idListField, textField } from "@/lib/validation";

export type CampaignState = { error?: string } | undefined;

export async function createCampaign(_state: CampaignState, formData: FormData): Promise<CampaignState> {
  const session = await requireRole("ADMIN");

  const nameField = textField(formData.get("name"), "Campaign name", { max: 120, required: true });
  const typeField = textField(formData.get("type"), "Type", { max: 50 });
  const descriptionField = textField(formData.get("description"), "Description", { max: 1000 });
  const segmentFields = formData.getAll("segment");
  if (segmentFields.length > 20 || !segmentFields.every((s) => typeof s === "string" && s.length > 0 && s.length <= 50)) {
    return { error: "Choose at most 20 valid segments." };
  }
  const invalid = firstFailure(nameField, typeField, descriptionField);
  if (invalid || !nameField.ok || nameField.value === null) return { error: invalid ?? "Campaign name is required." };
  const name = nameField.value;
  const type = typeField.ok ? typeField.value : null;
  const description = descriptionField.ok ? descriptionField.value : null;
  const segments = segmentFields as string[];

  const campaign = await prisma.campaign.create({
    data: { name, type, description, createdById: session.user.id },
  });

  if (segments.length > 0) {
    const matches = await prisma.customer.findMany({
      where: { segment: { in: segments }, blacklisted: false },
      select: { id: true },
    });
    // A single createMany with tens of thousands of rows (e.g. the "Lost"
    // segment alone is 20k+ customers) is slow and risks hitting Postgres's
    // bound-parameter limit — insert in chunks instead.
    const CHUNK = 2000;
    for (let i = 0; i < matches.length; i += CHUNK) {
      const chunk = matches.slice(i, i + CHUNK);
      await prisma.campaignMember.createMany({
        data: chunk.map((c) => ({ campaignId: campaign.id, customerId: c.id })),
        skipDuplicates: true,
      });
    }
  }

  await prisma.auditLog.create({
    data: {
      actorId: session.user.id,
      action: "CREATE_CAMPAIGN",
      targetType: "Campaign",
      targetId: campaign.id,
      metadata: { name, segments },
    },
  });

  revalidatePath("/admin/campaigns");
  redirect(`/admin/campaigns/${campaign.id}`);
}

export type AddMembersState = { error?: string; success?: string } | undefined;

export async function addCampaignMembers(_state: AddMembersState, formData: FormData): Promise<AddMembersState> {
  await requireRole("ADMIN");

  const campaignIdField = idField(formData.get("campaignId"), "Campaign");
  const idsField = idListField(formData.getAll("customerId"), "customer", 5000);
  if (!campaignIdField.ok) return { error: "Select at least one customer." };
  if (!idsField.ok) return { error: idsField.error };
  const campaignId = campaignIdField.value;
  const customerIds = idsField.value;
  if (!(await prisma.campaign.findUnique({ where: { id: campaignId }, select: { id: true } }))) {
    return { error: "Campaign not found." };
  }

  await prisma.campaignMember.createMany({
    data: customerIds.map((customerId) => ({ campaignId, customerId })),
    skipDuplicates: true,
  });

  revalidatePath(`/admin/campaigns/${campaignId}`);
  return { success: `Added ${customerIds.length} customers.` };
}
