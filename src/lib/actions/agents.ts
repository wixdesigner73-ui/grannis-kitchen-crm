"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requirePermission, requireRole } from "@/lib/dal";
import { checkNewPassword, describePasswordProblems, hashPassword } from "@/lib/password";
import { emailField, firstFailure, isValidId, textField } from "@/lib/validation";
import { returnAgentNumbers } from "@/lib/team/carry-db";

export async function toggleAgentStatus(agentId: string) {
  const session = await requireRole("ADMIN");
  if (!isValidId(agentId)) return;

  const agent = await prisma.user.findUnique({ where: { id: agentId } });
  if (!agent || agent.role !== "AGENT") return;

  const nextStatus = agent.agentStatus === "ACTIVE" ? "INACTIVE" : "ACTIVE";
  await prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id: agentId }, data: { agentStatus: nextStatus } });
    await tx.auditLog.create({
      data: {
        actorId: session.user.id,
        action: "TOGGLE_AGENT_STATUS",
        targetType: "User",
        targetId: agentId,
        metadata: { agentStatus: nextStatus },
      },
    });
    // A deactivated agent's open numbers go back to the pool at once.
    if (nextStatus === "INACTIVE") await returnAgentNumbers(tx, agentId, { id: session.user.id });
  });

  revalidatePath("/admin/agents");
}

// Distinct from agentStatus above: this doesn't touch login or account
// enablement, only whether the agent currently receives new leads from the
// daily assignment engine. Existing assigned leads are left alone — the
// admin reassigns those explicitly from the Assignments page if needed.
export async function toggleAgentDuty(agentId: string) {
  const session = await requirePermission("agents.duty"); // Owner and Manager
  if (!isValidId(agentId)) return;

  const agent = await prisma.user.findUnique({ where: { id: agentId } });
  if (!agent || agent.role !== "AGENT") return;

  const nextOnDuty = !agent.onDuty;
  await prisma.user.update({ where: { id: agentId }, data: { onDuty: nextOnDuty } });

  await prisma.auditLog.create({
    data: {
      actorId: session.user.id,
      action: "TOGGLE_AGENT_DUTY",
      targetType: "User",
      targetId: agentId,
      metadata: { onDuty: nextOnDuty },
    },
  });

  revalidatePath("/admin/agents");
  revalidatePath("/admin/assignments");
  revalidatePath("/admin/users");
  revalidatePath("/admin");
}

export type CreateAgentState = { error?: string; success?: string } | undefined;

export async function createAgent(_state: CreateAgentState, formData: FormData): Promise<CreateAgentState> {
  const session = await requireRole("ADMIN");

  const nameField = textField(formData.get("name"), "Name", { max: 100, required: true });
  const emailResult = emailField(formData.get("email"), "Email", { required: true });
  const invalid = firstFailure(nameField, emailResult);
  if (invalid) return { error: invalid };
  const name = nameField.ok ? nameField.value! : "";
  const email = emailResult.ok ? emailResult.value! : "";

  // The password is used exactly as typed (no trimming).
  const password = formData.get("password");
  if (typeof password !== "string" || password === "") return { error: "Password is required." };
  const problems = checkNewPassword(password, { email });
  if (problems.length > 0) return { error: describePasswordProblems(problems) };

  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) return { error: `An account with ${email} already exists.` };

  const passwordHash = await hashPassword(password);
  const agent = await prisma.user.create({
    // A new agent must choose their own password at the first sign-in.
    data: { name, email, passwordHash, role: "AGENT", agentStatus: "ACTIVE", mustChangePassword: true },
  });

  await prisma.auditLog.create({
    data: { actorId: session.user.id, action: "CREATE_AGENT", targetType: "User", targetId: agent.id, metadata: { name, email } },
  });

  revalidatePath("/admin/agents");
  return { success: `${name} added. They must choose a new password at their first sign-in.` };
}

export type DeleteAgentState = { error?: string; success?: string } | undefined;

// Agents with any call/audit/assignment history are never hard-deleted —
// that history must stay intact (same principle as "customers are never
// deleted", applied to agents). Deactivate instead for those; this only
// removes agents that were never actually used.
export async function deleteAgent(_state: DeleteAgentState, formData: FormData): Promise<DeleteAgentState> {
  const session = await requireRole("ADMIN");

  const agentId = formData.get("agentId");
  if (!isValidId(agentId)) return { error: "Missing agent." };

  const agent = await prisma.user.findUnique({ where: { id: agentId } });
  if (!agent || agent.role !== "AGENT") return { error: "Agent not found." };

  const [callLogs, callbacks, dailyAssignments, notes, auditLogs] = await Promise.all([
    prisma.callLog.count({ where: { agentId } }),
    prisma.callback.count({ where: { agentId } }),
    prisma.dailyAssignment.count({ where: { agentId } }),
    prisma.customerNote.count({ where: { authorId: agentId } }),
    prisma.auditLog.count({ where: { actorId: agentId } }),
  ]);

  if (callLogs + callbacks + dailyAssignments + notes + auditLogs > 0) {
    return { error: `${agent.name} has call/assignment history and can't be removed — deactivate them instead.` };
  }

  await prisma.$transaction(async (tx) => {
    await tx.customer.updateMany({ where: { assignedAgentId: agentId }, data: { assignedAgentId: null } });
    await tx.user.delete({ where: { id: agentId } });
  });

  await prisma.auditLog.create({
    data: { actorId: session.user.id, action: "DELETE_AGENT", targetType: "User", targetId: agentId, metadata: { name: agent.name, email: agent.email } },
  });

  revalidatePath("/admin/agents");
  return { success: `${agent.name} removed.` };
}
