"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/dal";
import { PHONE_ISSUE_LABELS, resolvePhoneChange } from "@/lib/phone";
import { emailField, firstFailure, idField, textField } from "@/lib/validation";

export type UpdateCustomerState = { error?: string; success?: string } | undefined;

export async function updateCustomerDetails(_state: UpdateCustomerState, formData: FormData): Promise<UpdateCustomerState> {
  const session = await requireRole("AGENT", "ADMIN");

  const customerIdField = idField(formData.get("customerId"), "Customer");
  const nameField = textField(formData.get("name"), "Name", { max: 200, required: true });
  const phoneField = textField(formData.get("phone"), "Phone", { max: 40, required: true });
  const emailText = textField(formData.get("email"), "Email", { max: 254 });
  const addressField = textField(formData.get("address"), "Address", { max: 500 });
  const cityField = textField(formData.get("city"), "City", { max: 100 });

  if (!customerIdField.ok) return { error: "Missing customer." };
  const invalid = firstFailure(nameField, phoneField, emailText, addressField, cityField);
  if (invalid || !nameField.ok || !phoneField.ok || !emailText.ok || !addressField.ok || !cityField.ok) {
    return { error: invalid ?? "Check the customer details." };
  }
  const customerId = customerIdField.value;
  const name = nameField.value as string;
  const phoneRaw = phoneField.value as string;
  const address = addressField.value;
  const city = cityField.value;

  const before = await prisma.customer.findUnique({
    where: { id: customerId },
    select: { name: true, phone: true, phoneE164: true, phoneStatus: true, email: true, address: true, city: true },
  });
  if (!before) return { error: "Customer not found." };

  // An unchanged email is kept as it is (old data may not be a perfect address);
  // a new or changed one must be a valid email.
  let email = emailText.value;
  if (email !== null && email !== before.email) {
    const checked = emailField(email, "Email");
    if (!checked.ok) return { error: checked.error };
    email = checked.value;
  }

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
