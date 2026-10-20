"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requirePermission, requireSession } from "@/lib/dal";
import { canManageUser } from "@/lib/permissions";
import { signOut } from "@/auth";
import { checkNewPassword, describePasswordProblems, hashPassword, verifyPasswordEqualTime } from "@/lib/password";
import { checkLoginAllowed, recordLoginFailure } from "@/lib/login-attempts";
import { clientIpFromHeaders, formatRetryMinutes } from "@/lib/login-throttle";
import { firstFailure, idField, textField } from "@/lib/validation";

export type PasswordState = { error?: string; success?: string } | undefined;

// The signed-in user changes their own password. Needs the current password;
// guessing it counts against the same lockout as a login. On success every
// session of this user ends (sessionVersion), including this one, so they sign in again.
export async function changeOwnPassword(_state: PasswordState, formData: FormData): Promise<PasswordState> {
  const session = await requireSession({ allowPasswordChange: true });

  const current = textField(formData.get("currentPassword"), "Current password", { max: 200, required: true });
  const next = textField(formData.get("newPassword"), "New password", { max: 200, required: true });
  const confirm = textField(formData.get("confirmPassword"), "Confirmation", { max: 200, required: true });
  const invalid = firstFailure(current, next, confirm);
  if (invalid) return { error: invalid };
  // Passwords are compared exactly as typed (no trimming, spaces count).
  const currentPassword = formData.get("currentPassword") as string;
  const newPassword = formData.get("newPassword") as string;
  if (newPassword !== (formData.get("confirmPassword") as string)) return { error: "The new password and its confirmation do not match." };

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { id: true, email: true, passwordHash: true },
  });
  if (!user) return { error: "Account not found." };

  const ip = clientIpFromHeaders(await headers());
  const gate = await checkLoginAllowed(user.email, ip);
  if (!gate.allowed) {
    const minutes = formatRetryMinutes(gate.retryAfterMs);
    return { error: `Too many failed attempts. Please wait ${minutes} minute${minutes === 1 ? "" : "s"} and try again.` };
  }
  if (!(await verifyPasswordEqualTime(currentPassword, user.passwordHash))) {
    await recordLoginFailure(user.email, ip, user.id);
    return { error: "The current password is not correct." };
  }

  const problems = checkNewPassword(newPassword, { email: user.email, currentPassword });
  if (problems.length > 0) return { error: describePasswordProblems(problems) };

  const passwordHash = await hashPassword(newPassword); // before the transaction: hashing is slow on purpose
  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: user.id },
      data: {
        passwordHash,
        passwordChangedAt: new Date(),
        mustChangePassword: false,
        sessionVersion: { increment: 1 },
      },
    });
    await tx.auditLog.create({
      data: { actorId: user.id, action: "PASSWORD_CHANGED", targetType: "User", targetId: user.id },
    });
  });

  await signOut({ redirectTo: "/login?changed=1" });
}

// The Owner sets a temporary password for another user (never for an Owner account);
// a Manager only for Agents and WhatsApp operators (canManageUser). That user must
// change it at the next sign-in, and all their open sessions end.
export async function resetUserPassword(_state: PasswordState, formData: FormData): Promise<PasswordState> {
  const session = await requirePermission("users.resetPassword");

  const userId = idField(formData.get("userId"), "User");
  const temp = textField(formData.get("temporaryPassword"), "Temporary password", { max: 200, required: true });
  const invalid = firstFailure(userId, temp);
  if (invalid || !userId.ok) return { error: invalid ?? "User is missing." };
  const temporaryPassword = formData.get("temporaryPassword") as string;

  if (userId.value === session.user.id) return { error: "Use “Change password” for your own account." };

  const user = await prisma.user.findUnique({ where: { id: userId.value }, select: { id: true, name: true, email: true, role: true } });
  if (!user) return { error: "User not found." };
  if (!canManageUser(session.user.effectiveRole, user.role)) return { error: "You are not allowed to reset this account's password." };

  const problems = checkNewPassword(temporaryPassword, { email: user.email });
  if (problems.length > 0) return { error: describePasswordProblems(problems) };

  const passwordHash = await hashPassword(temporaryPassword); // before the transaction: hashing is slow on purpose
  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: user.id },
      data: {
        passwordHash,
        passwordChangedAt: new Date(),
        mustChangePassword: true,
        sessionVersion: { increment: 1 },
      },
    });
    await tx.auditLog.create({
      data: { actorId: session.user.id, action: "PASSWORD_RESET", targetType: "User", targetId: user.id, metadata: { name: user.name } },
    });
  });

  revalidatePath("/admin/agents");
  revalidatePath("/admin/users");
  return { success: `Temporary password set for ${user.name}. They must change it at their next sign-in.` };
}
