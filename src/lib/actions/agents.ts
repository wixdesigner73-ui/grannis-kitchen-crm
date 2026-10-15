"use server";

import { revalidatePath } from "next/cache";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/dal";

export async function toggleAgentStatus(agentId: string) {
  const session = await requireRole("ADMIN");

  const agent = await prisma.user.findUnique({ where: { id: agentId } });
  if (!agent || agent.role !== "AGENT") return;

  const nextStatus = agent.agentStatus === "ACTIVE" ? "INACTIVE" : "ACTIVE";
  await prisma.user.update({ where: { id: agentId }, data: { agentStatus: nextStatus } });

  await prisma.auditLog.create({
    data: {
      actorId: session.user.id,
      action: "TOGGLE_AGENT_STATUS",
      targetType: "User",
      targetId: agentId,
      metadata: { agentStatus: nextStatus },
    },
  });

  revalidatePath("/admin/agents");
}

// Distinct from agentStatus above: this doesn't touch login or account
// enablement, only whether the agent currently receives new leads from the
// daily assignment engine. Existing assigned leads are left alone — the
// admin reassigns those explicitly from the Assignments page if needed.
export async function toggleAgentDuty(agentId: string) {
  const session = await requireRole("ADMIN");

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
}

export type CreateAgentState = { error?: string; success?: string } | undefined;

export async function createAgent(_state: CreateAgentState, formData: FormData): Promise<CreateAgentState> {
  const session = await requireRole("ADMIN");

  const name = (formData.get("name") as string | null)?.trim();
  const email = (formData.get("email") as string | null)?.trim().toLowerCase();
  const password = formData.get("password") as string | null;

  if (!name) return { error: "Name is required." };
  if (!email) return { error: "Email is required." };
  if (!password || password.length < 8) return { error: "Password must be at least 8 characters." };

  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) return { error: `An account with ${email} already exists.` };

  const passwordHash = await bcrypt.hash(password, 12);
  const agent = await prisma.user.create({
    data: { name, email, passwordHash, role: "AGENT", agentStatus: "ACTIVE" },
  });

  await prisma.auditLog.create({
    data: { actorId: session.user.id, action: "CREATE_AGENT", targetType: "User", targetId: agent.id, metadata: { name, email } },
  });

  revalidatePath("/admin/agents");
  return { success: `${name} added.` };
}

export type DeleteAgentState = { error?: string; success?: string } | undefined;

// Agents with any call/audit/assignment history are never hard-deleted —
// that history must stay intact (same principle as "customers are never
// deleted", applied to agents). Deactivate instead for those; this only
// removes agents that were never actually used.
export async function deleteAgent(_state: DeleteAgentState, formData: FormData): Promise<DeleteAgentState> {
  const session = await requireRole("ADMIN");

  const agentId = formData.get("agentId") as string | null;
  if (!agentId) return { error: "Missing agent." };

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
