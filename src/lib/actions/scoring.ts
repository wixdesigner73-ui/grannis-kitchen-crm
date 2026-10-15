"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/dal";
import { recomputeAllCustomerScores } from "@/lib/customer-scoring";

export async function recalculateAllScores() {
  await requireRole("ADMIN");
  const count = await recomputeAllCustomerScores(prisma);
  revalidatePath("/admin/customers");
  revalidatePath("/admin/settings");
  return count;
}
