"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/dal";
import { canManageUser, creatableRoles, ROLE_LABELS } from "@/lib/permissions";
import { checkNewPassword, describePasswordProblems, hashPassword } from "@/lib/password";
import { emailField, firstFailure, idField, textField } from "@/lib/validation";
import { returnAgentNumbers } from "@/lib/team/carry-db";
import type { Role } from "@/generated/prisma/enums";

export type UserActionState = { error?: string; success?: string; topUpAgentId?: string } | undefined;

// Creates a Manager, Agent or WhatsApp operator. Who may create which role is the
// rule in src/lib/permissions.ts (creatableRoles). The new person gets a temporary
// password and must choose their own at the first sign-in. Nobody is ever deleted here.
export async function createUser(_state: UserActionState, formData: FormData): Promise<UserActionState> {
  const session = await requirePermission("users.create");

  const nameField = textField(formData.get("name"), "Name", { max: 100, required: true });
  const emailResult = emailField(formData.get("email"), "Email", { required: true });
  const invalid = firstFailure(nameField, emailResult);
  if (invalid || !nameField.ok || !emailResult.ok) return { error: invalid ?? "Check the details." };
  const name = nameField.value as string;
  const email = emailResult.value as string;

  const requestedRole = formData.get("role");
  const allowedRoles = creatableRoles(session.user.effectiveRole);
  const role = allowedRoles.find((r) => r === requestedRole);
  if (!role) return { error: "You cannot create an account with that role." };

  // The password is used exactly as typed (no trimming).
  const password = formData.get("password");
  if (typeof password !== "string" || password === "") return { error: "A temporary password is required." };
  const problems = checkNewPassword(password, { email });
  if (problems.length > 0) return { error: describePasswordProblems(problems) };

  if (await prisma.user.findUnique({ where: { email }, select: { id: true } })) {
    return { error: `An account with ${email} already exists.` };
  }

  const passwordHash = await hashPassword(password);
  const user = await prisma.user.create({
    data: { name, email, passwordHash, role: role as Role, agentStatus: "ACTIVE", mustChangePassword: true },
  });

  await prisma.auditLog.create({
    data: {
      actorId: session.user.id,
      action: "USER_CREATED",
      targetType: "User",
      targetId: user.id,
      metadata: { name, email, role },
      after: { role },
    },
  });

  revalidatePath("/admin/users");
  return { success: `${name} added as ${ROLE_LABELS[role]}. They must choose a new password at their first sign-in.` };
}

// Deactivates or reactivates an account. A deactivated user is signed out at once
// (sessions are checked against the database) and cannot sign in; nothing is deleted.
export async function setUserStatus(_state: UserActionState, formData: FormData): Promise<UserActionState> {
  const session = await requirePermission("users.deactivate");

  const userId = idField(formData.get("userId"), "User");
  const status = formData.get("status");
  if (!userId.ok || (status !== "ACTIVE" && status !== "INACTIVE")) return { error: "Missing user." };
  if (userId.value === session.user.id) return { error: "You cannot deactivate your own account." };

  const target = await prisma.user.findUnique({
    where: { id: userId.value },
    select: { id: true, name: true, role: true, agentStatus: true },
  });
  if (!target) return { error: "User not found." };
  if (!canManageUser(session.user.effectiveRole, target.role)) return { error: "You are not allowed to change this account." };
  if (target.agentStatus === status) return { success: "No change needed." };

  await prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id: target.id }, data: { agentStatus: status } });
    await tx.auditLog.create({
      data: {
        actorId: session.user.id,
        action: status === "INACTIVE" ? "USER_DEACTIVATED" : "USER_REACTIVATED",
        targetType: "User",
        targetId: target.id,
        before: { agentStatus: target.agentStatus },
        after: { agentStatus: status },
      },
    });
    // A deactivated agent's open numbers go back to the pool at once, so they are not stuck with someone who cannot work them.
    if (status === "INACTIVE" && target.role === "AGENT") await returnAgentNumbers(tx, target.id, { id: session.user.id });
  });

  revalidatePath("/admin/users");
  revalidatePath("/admin/agents");
  // a reactivated agent gets no numbers by themselves: the screen offers "Top up now" (the daily run for this agent only)
  if (status === "ACTIVE" && target.role === "AGENT") return { success: `${target.name} reactivated. They have no numbers for today yet.`, topUpAgentId: target.id };
  return { success: status === "INACTIVE" ? `${target.name} deactivated.` : `${target.name} reactivated.` };
}
