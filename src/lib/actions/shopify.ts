"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/dal";
import { runFullSync } from "@/lib/shopify/sync";

export type SyncState = { error?: string; success?: string } | undefined;

export async function triggerManualSync(): Promise<SyncState> {
  const session = await requireRole("ADMIN");

  const connection = await prisma.shopifyConnection.findFirst();
  if (!connection) return { error: "No Shopify store connected." };

  try {
    await runFullSync(connection, session.user.id);
    revalidatePath("/admin/settings/shopify");
    return { success: "Sync completed." };
  } catch (error) {
    revalidatePath("/admin/settings/shopify");
    return { error: error instanceof Error ? error.message : "Sync failed." };
  }
}

export async function disconnectShopify(): Promise<SyncState> {
  const session = await requireRole("ADMIN");

  const connection = await prisma.shopifyConnection.findFirst();
  if (!connection) return { error: "No Shopify store connected." };

  await prisma.shopifyConnection.delete({ where: { id: connection.id } });
  await prisma.auditLog.create({
    data: { actorId: session.user.id, action: "DISCONNECT_SHOPIFY", targetType: "ShopifyConnection", targetId: connection.id },
  });

  revalidatePath("/admin/settings/shopify");
  return { success: "Disconnected." };
}
