"use server";

import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/dal";
import { writeAudit } from "@/lib/audit";
import { isSwitchOn } from "@/lib/settings/store";
import { todayDateKey } from "@/lib/time";
import { idField } from "@/lib/validation";
import { loadPopup, searchCustomers } from "@/lib/workspace/db";
import type { OpenResult, SearchResult } from "@/lib/workspace/types";

// The call workspace (requirements 7B). Every action checks the role first and then the WORKSPACE_MODE switch, so
// switching it OFF closes the popup for everyone at once. Logging the call itself is recordCallOutcome (unchanged).

const OFF = "The call popup is switched off.";

export async function openWorkspaceCustomer(customerId: string, source: "list" | "search"): Promise<OpenResult> {
  const session = await requireRole("AGENT", "ADMIN");
  if (!(await isSwitchOn("WORKSPACE_MODE", prisma))) return { ok: false, error: OFF };
  const id = idField(customerId, "Customer");
  if (!id.ok) return { ok: false, error: id.error };
  // The safety check runs here, every time a customer is opened (requirements 7B).
  return loadPopup(prisma, { customerId: id.value, meId: session.user.id, source: source === "search" ? "search" : "list", now: new Date() });
}

// "Skip for now": the number is not disposed; it moves to the bottom of today's list.
export async function skipWorkspaceCustomer(customerId: string): Promise<{ ok: boolean; error?: string }> {
  const session = await requireRole("AGENT", "ADMIN");
  if (!(await isSwitchOn("WORKSPACE_MODE", prisma))) return { ok: false, error: OFF };
  const id = idField(customerId, "Customer");
  if (!id.ok) return { ok: false, error: id.error };
  const now = new Date();
  const mine = await prisma.dailyAssignment.findMany({ where: { customerId: id.value, agentId: session.user.id, status: "PENDING" }, select: { id: true, skippedAt: true } });
  if (mine.length > 0) {
    await prisma.$transaction(async (tx) => {
      await tx.dailyAssignment.updateMany({ where: { id: { in: mine.map((a) => a.id) } }, data: { skippedAt: now } });
      await writeAudit(tx, {
        actorId: session.user.id,
        action: "ASSIGNMENT_SKIPPED",
        targetType: "Customer",
        targetId: id.value,
        before: { skippedAt: mine[0].skippedAt },
        after: { skippedAt: now },
        metadata: { day: todayDateKey(now), assignments: mine.length },
      });
    });
  }
  return { ok: true };
}

export async function searchWorkspace(text: string): Promise<SearchResult> {
  const session = await requireRole("AGENT", "ADMIN");
  if (!(await isSwitchOn("WORKSPACE_MODE", prisma))) return { ok: false, error: OFF };
  if (typeof text !== "string" || text.length > 80) return { ok: false, error: "Search text is too long." };
  return searchCustomers(prisma, { meId: session.user.id, text, now: new Date() });
}
