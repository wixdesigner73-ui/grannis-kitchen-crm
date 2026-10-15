"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/dal";
import { normalizePhone } from "@/lib/csv-import";

export type UpdateCustomerState = { error?: string; success?: string } | undefined;

export async function updateCustomerDetails(_state: UpdateCustomerState, formData: FormData): Promise<UpdateCustomerState> {
  const session = await requireRole("AGENT", "ADMIN");

  const customerId = formData.get("customerId") as string | null;
  const name = (formData.get("name") as string | null)?.trim();
  const phoneRaw = (formData.get("phone") as string | null)?.trim();
  const email = (formData.get("email") as string | null)?.trim() || null;
  const address = (formData.get("address") as string | null)?.trim() || null;
  const city = (formData.get("city") as string | null)?.trim() || null;

  if (!customerId) return { error: "Missing customer." };
  if (!name) return { error: "Name is required." };
  if (!phoneRaw) return { error: "Phone is required." };

  const phone = normalizePhone(phoneRaw);
  if (!phone) return { error: "Enter a valid phone number, e.g. 0301-1234567." };

  const existingWithPhone = await prisma.customer.findUnique({ where: { phone } });
  if (existingWithPhone && existingWithPhone.id !== customerId) {
    return { error: `Phone number already belongs to ${existingWithPhone.name}.` };
  }

  const before = await prisma.customer.findUnique({
    where: { id: customerId },
    select: { name: true, phone: true, email: true, address: true, city: true },
  });
  if (!before) return { error: "Customer not found." };

  await prisma.customer.update({
    where: { id: customerId },
    data: { name, phone, email, address, city },
  });

  await prisma.auditLog.create({
    data: {
      actorId: session.user.id,
      action: "UPDATE_CUSTOMER_DETAILS",
      targetType: "Customer",
      targetId: customerId,
      metadata: { before, after: { name, phone, email, address, city } },
    },
  });

  revalidatePath(`/admin/customers/${customerId}`);
  revalidatePath(`/agent/customers/${customerId}`);
  revalidatePath("/admin/customers");
  return { success: "Customer details updated." };
}
