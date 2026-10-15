"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/dal";
import { generateDailyAssignments, categorizeCustomer, type GenerateAssignmentsResult } from "@/lib/assignment";

function today(): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
}

export async function runDailyAssignment(): Promise<GenerateAssignmentsResult> {
  const session = await requireRole("ADMIN");

  const result = await prisma.$transaction(
    async (tx) => generateDailyAssignments(tx, new Date()),
    { timeout: 30_000 }
  );

  await prisma.auditLog.create({
    data: {
      actorId: session.user.id,
      action: "RUN_DAILY_ASSIGNMENT",
      targetType: "DailyAssignment",
      metadata: result,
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

  const customerId = formData.get("customerId") as string;
  const agentId = formData.get("agentId") as string;
  if (!customerId || !agentId) return { error: "Select an agent." };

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
        assignDate: today(),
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
  const customerId = formData.get("customerId") as string;
  if (!customerId) return { error: "Missing customer." };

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

  const agentId = formData.get("agentId") as string;
  const customerIds = formData.getAll("customerId") as string[];
  if (!agentId || customerIds.length === 0) {
    return { error: "Select an agent and at least one customer." };
  }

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
          assignDate: today(),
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
