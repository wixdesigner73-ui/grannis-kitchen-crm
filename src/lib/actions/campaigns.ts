"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/dal";

export type CampaignState = { error?: string } | undefined;

export async function createCampaign(_state: CampaignState, formData: FormData): Promise<CampaignState> {
  const session = await requireRole("ADMIN");

  const name = (formData.get("name") as string | null)?.trim();
  const type = (formData.get("type") as string | null)?.trim() || null;
  const description = (formData.get("description") as string | null)?.trim() || null;
  const segments = formData.getAll("segment") as string[];

  if (!name) return { error: "Campaign name is required." };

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

  const campaignId = formData.get("campaignId") as string;
  const customerIds = formData.getAll("customerId") as string[];
  if (!campaignId || customerIds.length === 0) {
    return { error: "Select at least one customer." };
  }

  await prisma.campaignMember.createMany({
    data: customerIds.map((customerId) => ({ campaignId, customerId })),
    skipDuplicates: true,
  });

  revalidatePath(`/admin/campaigns/${campaignId}`);
  return { success: `Added ${customerIds.length} customers.` };
}
