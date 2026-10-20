"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/dal";
import { PHONE_ISSUE_LABELS, resolvePhoneChange } from "@/lib/phone";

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

  const before = await prisma.customer.findUnique({
    where: { id: customerId },
    select: { name: true, phone: true, phoneE164: true, phoneStatus: true, email: true, address: true, city: true },
  });
  if (!before) return { error: "Customer not found." };

  // An unchanged phone is left exactly as stored (even an old landline-style
  // number), so editing only the address never fails because of the phone.
  const change = resolvePhoneChange(before.phone, phoneRaw);
  let phone = before.phone;
  let phoneFields: { phoneE164?: string; phoneStatus?: "VALID"; phoneIssue?: null } = {};
  if (change.kind === "CHANGED") {
    if (change.result.status !== "VALID") {
      return {
        error: `Enter a valid mobile number, e.g. 0301-1234567 (${PHONE_ISSUE_LABELS[change.result.issue]}).`,
      };
    }
    phone = change.result.local;
    phoneFields = { phoneE164: change.result.e164, phoneStatus: "VALID", phoneIssue: null };

    const existingWithPhone = await prisma.customer.findFirst({
      where: { OR: [{ phoneE164: change.result.e164 }, { phone }], NOT: { id: customerId } },
    });
    if (existingWithPhone) {
      return { error: `Phone number already belongs to ${existingWithPhone.name}.` };
    }
  }

  await prisma.customer.update({
    where: { id: customerId },
    data: { name, phone, ...phoneFields, email, address, city },
  });

  await prisma.auditLog.create({
    data: {
      actorId: session.user.id,
      action: "UPDATE_CUSTOMER_DETAILS",
      targetType: "Customer",
      targetId: customerId,
      metadata: {
        before,
        after: { name, phone, phoneE164: phoneFields.phoneE164 ?? before.phoneE164, email, address, city },
      },
    },
  });

  revalidatePath(`/admin/customers/${customerId}`);
  revalidatePath(`/agent/customers/${customerId}`);
  revalidatePath("/admin/customers");
  return { success: "Customer details updated." };
}
