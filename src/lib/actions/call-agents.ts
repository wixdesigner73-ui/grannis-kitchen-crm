"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/dal";
import { writeAudit } from "@/lib/audit";
import { idField, textField } from "@/lib/validation";

export type CallAgentState = { error?: string; success?: string } | undefined;

const KINDS = ["USER", "FORMER", "SYSTEM"] as const;

// Says who a call-agent name from the etaps call log is (T-HISTORY). Owner and Manager. The call import will not run
// until every name has an answer. Nothing else changes: the answer is only used to label the old calls.
export async function confirmCallAgent(_state: CallAgentState, formData: FormData): Promise<CallAgentState> {
  const session = await requirePermission("etapsUsers.map");
  const key = textField(formData.get("key"), "Name", { max: 120, required: false });
  const kind = formData.get("kind");
  if (!key.ok || typeof kind !== "string" || !(KINDS as readonly string[]).includes(kind)) return { error: "Choose who this name is." };

  let userId: string | null = null;
  if (kind === "USER") {
    const id = idField(formData.get("userId"), "Agent");
    if (!id.ok) return { error: "Choose the CRM agent this name is." };
    const user = await prisma.user.findUnique({ where: { id: id.value as string }, select: { id: true } });
    if (!user) return { error: "That agent does not exist." };
    userId = user.id;
  }
  const existing = await prisma.callAgentAlias.findUnique({ where: { key: (key.value as string) ?? "" } });
  if (!existing) return { error: "That name is not in the list." };
  await prisma.callAgentAlias.update({ where: { key: existing.key }, data: { kind: kind as (typeof KINDS)[number], userId, confirmedById: session.user.id, confirmedAt: new Date() } });
  await writeAudit(prisma, {
    actorId: session.user.id, action: "CALL_AGENT_CONFIRMED", targetType: "CallAgentAlias", targetId: existing.key,
    before: { kind: existing.kind, userId: existing.userId }, after: { kind, userId }, metadata: { callCount: existing.callCount },
  });
  revalidatePath("/admin/call-agents");
  return { success: "Saved." };
}
