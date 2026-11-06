"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/dal";
import { generateDailyAssignments, categorizeCustomer, type GenerateAssignmentsResult } from "@/lib/assignment";
import { todayDbDate } from "@/lib/time";
import { isSwitchOn } from "@/lib/settings/store";
import { releaseCarried } from "@/lib/team/carry-db";
import { firstFailure, idField, idListField } from "@/lib/validation";

// The agent must exist, be an AGENT and be active: an id from a form is not trusted.
async function activeAgentExists(agentId: string): Promise<boolean> {
  const agent = await prisma.user.findUnique({ where: { id: agentId }, select: { role: true, agentStatus: true } });
  return agent?.role === "AGENT" && agent.agentStatus === "ACTIVE";
}

export async function runDailyAssignment(): Promise<GenerateAssignmentsResult> {
  const session = await requireRole("ADMIN");

  const now = new Date();
  const { result, carried } = await prisma.$transaction(
    async (tx) => {
      // With the carry-forward switch ON, every uncalled number from earlier days is checked again first: the ones that are
      // over the limit or no longer allowed go back to the pool, so the engine below can hand them out again.
      const carried = (await isSwitchOn("CARRY_FORWARD_MODE", tx)) ? await releaseCarried(tx, now, { id: session.user.id }) : null;
      return { result: await generateDailyAssignments(tx, now), carried };
    },
    { timeout: 120_000, maxWait: 20_000 }
  );

  await prisma.auditLog.create({
    data: {
      actorId: session.user.id,
      action: "RUN_DAILY_ASSIGNMENT",
      targetType: "DailyAssignment",
      metadata: carried ? { ...result, returnedToPool: carried.returned } : result,
    },
  });

  revalidatePath("/admin/assignments");
  revalidatePath("/agent");
  return result;
}

export type AssignState = { error?: string; success?: string } | undefined;

// Admin manual assign/reassign: creates today's PENDING assignment for the
// customer→agent pair, cancelling any other active assignment first, and
// establishes ownership. Explicit admin action, so it overrides the
// duplicate-assignment prevention that the daily engine enforces.
export async function assignCustomerToAgent(_state: AssignState, formData: FormData): Promise<AssignState> {
  const session = await requireRole("ADMIN");

  const customerIdField = idField(formData.get("customerId"), "Customer");
  const agentIdField = idField(formData.get("agentId"), "Agent");
  if (firstFailure(customerIdField, agentIdField) || !customerIdField.ok || !agentIdField.ok) return { error: "Select an agent." };
  const customerId = customerIdField.value;
  const agentId = agentIdField.value;
  if (!(await activeAgentExists(agentId))) return { error: "Choose an active agent." };

  const customer = await prisma.customer.findUnique({
    where: { id: customerId },
    select: { segment: true, currentStatusKey: true },
  });
  if (!customer) return { error: "Customer not found." };

  await prisma.$transaction(async (tx) => {
    await tx.dailyAssignment.updateMany({
      where: { customerId, status: "PENDING" },
      data: { status: "CANCELLED" },
    });
    await tx.dailyAssignment.create({
      data: {
        customerId,
        agentId,
        assignDate: todayDbDate(),
        leadCategory: categorizeCustomer(customer),
        status: "PENDING",
      },
    });
    await tx.customer.update({ where: { id: customerId }, data: { assignedAgentId: agentId } });
    await tx.auditLog.create({
      data: {
        actorId: session.user.id,
        action: "ASSIGN_CUSTOMER",
        targetType: "Customer",
        targetId: customerId,
        metadata: { agentId },
      },
    });
  });

  revalidatePath("/admin/assignments");
  revalidatePath(`/admin/customers/${customerId}`);
  return { success: "Assigned." };
}

export async function unassignCustomer(_state: AssignState, formData: FormData): Promise<AssignState> {
  const session = await requireRole("ADMIN");
  const customerIdField = idField(formData.get("customerId"), "Customer");
  if (!customerIdField.ok) return { error: "Missing customer." };
  const customerId = customerIdField.value;
  if (!(await prisma.customer.findUnique({ where: { id: customerId }, select: { id: true } }))) return { error: "Customer not found." };

  await prisma.$transaction(async (tx) => {
    await tx.dailyAssignment.updateMany({
      where: { customerId, status: "PENDING" },
      data: { status: "CANCELLED" },
    });
    await tx.customer.update({ where: { id: customerId }, data: { assignedAgentId: null } });
    await tx.auditLog.create({
      data: { actorId: session.user.id, action: "UNASSIGN_CUSTOMER", targetType: "Customer", targetId: customerId },
    });
  });

  revalidatePath("/admin/assignments");
  revalidatePath(`/admin/customers/${customerId}`);
  return { success: "Unassigned." };
}

export type BulkAssignState = { error?: string; success?: string } | undefined;

export async function bulkAssignCustomers(_state: BulkAssignState, formData: FormData): Promise<BulkAssignState> {
  const session = await requireRole("ADMIN");

  const agentIdField = idField(formData.get("agentId"), "Agent");
  if (!agentIdField.ok) return { error: "Select an agent and at least one customer." };
  const idsField = idListField(formData.getAll("customerId"), "customer", 500);
  if (!idsField.ok) return { error: idsField.error };
  const agentId = agentIdField.value;
  const customerIds = idsField.value;
  if (!(await activeAgentExists(agentId))) return { error: "Choose an active agent." };

  const customers = await prisma.customer.findMany({
    where: { id: { in: customerIds } },
    select: { id: true, segment: true, currentStatusKey: true },
  });

  await prisma.$transaction(async (tx) => {
    for (const customer of customers) {
      await tx.dailyAssignment.updateMany({
        where: { customerId: customer.id, status: "PENDING" },
        data: { status: "CANCELLED" },
      });
      await tx.dailyAssignment.create({
        data: {
          customerId: customer.id,
          agentId,
          assignDate: todayDbDate(),
          leadCategory: categorizeCustomer(customer),
          status: "PENDING",
        },
      });
      await tx.customer.update({ where: { id: customer.id }, data: { assignedAgentId: agentId } });
    }
    await tx.auditLog.create({
      data: {
        actorId: session.user.id,
        action: "BULK_ASSIGN_CUSTOMERS",
        targetType: "Customer",
        metadata: { agentId, customerIds: customers.map((c) => c.id) },
      },
    });
  });

  revalidatePath("/admin/assignments");
  return { success: `Assigned ${customers.length} customers.` };
}
