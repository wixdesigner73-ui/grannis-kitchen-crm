"use server";

import { createHash } from "node:crypto";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/dal";
import { can } from "@/lib/permissions";
import { activeAgent, assignCustomers, checkCustomers, countRemaining, moveRemaining, previewList, returnToPool, topUpAgent, type MoveScope } from "@/lib/assign/db";
import { MAX_LIST_ENTRIES, parsePhoneList } from "@/lib/assign/phone-list";
import { MIN_OVERRIDE_REASON, VERDICT_LABELS, type PreviewCounts, type VerdictKind } from "@/lib/assign/verdict";
import { idField } from "@/lib/validation";
import { normalizePhone } from "@/lib/phone";

// Every action here checks the permission on the server first (roles: docs/PLAN.md 8.2). Facts are read again at the moment of
// saving: a preview is only a preview. The customer's owner is never changed.

const MAX_FILE_BYTES = 512 * 1024;
const text = (v: FormDataEntryValue | null, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

export type AssignState = { error?: string; success?: string } | undefined;

const refresh = () => {
  revalidatePath("/admin/assignments");
  revalidatePath("/admin/assignments/manual");
  revalidatePath("/admin/assignments/record");
  revalidatePath("/admin");
  revalidatePath("/agent");
};

function summary(r: { assigned: number; moved: number; overridden: number; skipped: Record<string, number> }, extra = ""): string {
  const skipped = Object.entries(r.skipped).reduce((a, [, n]) => a + n, 0);
  const parts = [`${r.assigned} assigned`, `${r.moved} moved from another agent`];
  if (r.overridden > 0) parts.push(`${r.overridden} by Owner override`);
  if (skipped > 0) parts.push(`${skipped} not done (${Object.entries(r.skipped).map(([k, n]) => `${n} ${SKIP_WORDS[k] ?? k}`).join(", ")})`);
  return parts.join(", ") + "." + extra;
}
const SKIP_WORDS: Record<string, string> = {
  NEVER: "never assigned (Stop list, unusable phone or unknown)",
  NEEDS_OVERRIDE: "refused (only the Owner can override)",
  OVERRIDE_REASON_MISSING: "refused (override needs a written reason)",
  NEEDS_MOVE_CHOICE: "with another agent (not moved)",
  NOTHING_TO_DO: "already with this agent",
  UNKNOWN: "not found",
};

// ---------------------------------------------------------------------------------------------- (a) one customer

export async function assignOneAction(_state: AssignState, formData: FormData): Promise<AssignState> {
  const session = await requirePermission("assignments.manual");
  const customerId = idField(formData.get("customerId"), "Customer");
  const agentId = idField(formData.get("agentId"), "Agent");
  if (!customerId.ok || !agentId.ok) return { error: "Choose a customer and an agent." };
  const canOverride = can(session.user.effectiveRole, "assignments.override");
  const reason = text(formData.get("overrideReason"), 300);
  try {
    const r = await assignCustomers(prisma, { actor: { id: session.user.id, canOverride }, targetAgentId: agentId.value, customerIds: [customerId.value], moveElsewhere: formData.get("move") === "1", overrideReason: reason || null, now: new Date() });
    refresh();
    revalidatePath(`/admin/customers/${customerId.value}`);
    if (r.assigned + r.moved === 0) return { error: describeNone(r.skipped, canOverride) };
    return { success: r.moved > 0 ? "Moved to this agent." : "Assigned." };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

function describeNone(skipped: Record<string, number>, canOverride: boolean): string {
  const k = Object.keys(skipped)[0];
  if (k === "NEVER") return "This number cannot be assigned: it is on the Stop list, has no usable phone, or is not in the CRM.";
  if (k === "NEEDS_OVERRIDE") return canOverride ? "Not allowed right now. Tick the override box and write a reason." : "Not allowed right now (for example recently ordered or paused). Only the Owner can override.";
  if (k === "OVERRIDE_REASON_MISSING") return `An override needs a written reason of at least ${MIN_OVERRIDE_REASON} characters.`;
  if (k === "NEEDS_MOVE_CHOICE") return "This number is already assigned to another agent. Tick \"move to this agent\" to take it over.";
  if (k === "NOTHING_TO_DO") return "This number is already with this agent.";
  return "Nothing was assigned.";
}

// Searches by phone (any spelling) or by name, for the "assign one customer" box. Owner and Manager.
export type FoundCustomer = { id: string; name: string; phone: string; assignedTo: string | null };
export async function searchCustomersForAssign(query: string): Promise<FoundCustomer[]> {
  await requirePermission("assignments.manual");
  const q = query.trim().slice(0, 60);
  if (q.length < 3) return [];
  const p = normalizePhone(q);
  const where = p.status === "VALID" ? { OR: [{ phoneE164: p.e164 }, { phone: p.local }] } : /\d{4,}/.test(q) ? { phone: { contains: q.replace(/\D/g, "").slice(-7) } } : { name: { contains: q, mode: "insensitive" as const } };
  const rows = await prisma.customer.findMany({
    where, take: 8, orderBy: { name: "asc" },
    select: { id: true, name: true, phone: true, dailyAssignments: { where: { status: "PENDING" }, take: 1, orderBy: { assignDate: "desc" }, select: { agent: { select: { name: true } } } } },
  });
  return rows.map((r) => ({ id: r.id, name: r.name, phone: r.phone, assignedTo: r.dailyAssignments[0]?.agent.name ?? null }));
}

export async function unassignAction(_state: AssignState, formData: FormData): Promise<AssignState> {
  const session = await requirePermission("assignments.manual");
  const customerId = idField(formData.get("customerId"), "Customer");
  if (!customerId.ok) return { error: "Missing customer." };
  const n = await returnToPool(prisma, customerId.value, session.user.id, new Date());
  refresh();
  return n > 0 ? { success: "Taken off the agent and returned to the pool." } : { error: "It was not assigned." };
}

// ------------------------------------------------------------------------------------------------ (b) a list of phones

export type PreviewRowView = { phone: string; name: string | null; customerId: string | null; kind: VerdictKind; label: string; reasons: string[]; elsewhere: string | null };
export type ListState = {
  error?: string;
  success?: string;
  preview?: { agentId: string; agentName: string; rows: PreviewRowView[]; counts: PreviewCounts; unusable: { line: number; preview: string }[]; duplicates: number; hash: string };
} | undefined;

async function listText(formData: FormData): Promise<{ text: string } | { error: string }> {
  const file = formData.get("file");
  let body = text(formData.get("phones"), 200_000);
  if (file instanceof File && file.size > 0) {
    if (file.size > MAX_FILE_BYTES) return { error: "The file is larger than 512 KB." };
    body = `${body}\n${await file.text()}`;
  }
  return { text: body };
}

const hashOf = (rows: { customerId: string | null; kind: string; elsewhere: string | null }[]) =>
  createHash("sha256").update(JSON.stringify(rows.map((r) => [r.customerId, r.kind, r.elsewhere]).sort())).digest("hex").slice(0, 16);

async function buildPreview(formData: FormData, now: Date): Promise<{ error: string } | { agentId: string; agentName: string; parsed: ReturnType<typeof parsePhoneList>; view: NonNullable<NonNullable<ListState>["preview"]> }> {
  const agent = idField(formData.get("agentId"), "Agent");
  if (!agent.ok) return { error: "Choose the agent." };
  const target = await activeAgent(prisma, agent.value);
  if (!target) return { error: "Choose an active agent." };
  const t = await listText(formData);
  if ("error" in t) return t;
  const parsed = parsePhoneList(t.text);
  if (parsed.phones.length === 0) return { error: "No usable phone numbers found in what you pasted or uploaded." };
  if (parsed.phones.length > MAX_LIST_ENTRIES) return { error: `At most ${MAX_LIST_ENTRIES} numbers at a time.` };
  const p = await previewList(prisma, parsed, target.id, now);
  const rows: PreviewRowView[] = p.rows.map((r) => ({
    phone: r.phone, name: r.name, customerId: r.customerId, kind: r.verdict.kind, label: VERDICT_LABELS[r.verdict.kind],
    reasons: r.verdict.reasons.map((x) => x.label), elsewhere: r.verdict.elsewhere?.agentName ?? null,
  }));
  return { agentId: target.id, agentName: target.name, parsed, view: { agentId: target.id, agentName: target.name, rows, counts: p.counts, unusable: p.unusable, duplicates: p.duplicates, hash: hashOf(rows) } };
}

export async function previewListAction(_state: ListState, formData: FormData): Promise<ListState> {
  await requirePermission("assignments.manual");
  const b = await buildPreview(formData, new Date());
  if ("error" in b) return { error: b.error };
  return { preview: b.view };
}

export async function confirmListAction(_state: ListState, formData: FormData): Promise<ListState> {
  const session = await requirePermission("assignments.manual");
  const canOverride = can(session.user.effectiveRole, "assignments.override");
  const now = new Date();
  const b = await buildPreview(formData, now);
  if ("error" in b) return { error: b.error };
  // what was read on the screen must still be true
  if (b.view.hash !== text(formData.get("previewHash"), 40)) return { error: "The numbers changed since the preview (another assignment or an order came in). Check again.", preview: b.view };
  const customerIds = b.view.rows.flatMap((r) => (r.customerId ? [r.customerId] : []));
  try {
    const r = await assignCustomers(prisma, { actor: { id: session.user.id, canOverride }, targetAgentId: b.agentId, customerIds, moveElsewhere: formData.get("move") === "1", overrideReason: text(formData.get("overrideReason"), 300) || null, now, action: "ASSIGNMENT_MANUAL_LIST" });
    refresh();
    return { success: `${b.agentName}: ${summary(r)}` };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

// --------------------------------------------------------------------------------------------- (c) move the remaining numbers

export type MoveState = { error?: string; success?: string; check?: { fromName: string; toName: string; remaining: { total: number; today: number; carried: number }; counts: PreviewCounts } } | undefined;

export async function moveAction(_state: MoveState, formData: FormData): Promise<MoveState> {
  const session = await requirePermission("assignments.manual");
  const canOverride = can(session.user.effectiveRole, "assignments.override");
  const from = idField(formData.get("fromAgentId"), "From");
  const to = idField(formData.get("toAgentId"), "To");
  if (!from.ok || !to.ok) return { error: "Choose both agents." };
  if (from.value === to.value) return { error: "Choose two different agents." };
  const scopeRaw = text(formData.get("scope"), 10);
  const scope: MoveScope = scopeRaw === "TODAY" || scopeRaw === "CARRIED" ? scopeRaw : "ALL";
  const limitRaw = Number.parseInt(text(formData.get("limit"), 6), 10);
  const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, 1000) : null;
  const now = new Date();
  const intent = text(formData.get("intent"), 10);

  try {
    if (intent === "check") {
      const [target, source] = await Promise.all([activeAgent(prisma, to.value), prisma.user.findUnique({ where: { id: from.value }, select: { name: true, role: true } })]);
      if (!target) return { error: "Choose an active agent to receive the numbers." };
      if (!source || source.role !== "AGENT") return { error: "The agent to take numbers from was not found." };
      const remaining = await countRemaining(prisma, from.value, now);
      const rows = await prisma.dailyAssignment.findMany({ where: { agentId: from.value, status: "PENDING" }, take: limit ?? 1000, orderBy: [{ assignDate: "asc" }, { id: "asc" }], select: { customerId: true } });
      const verdicts = await checkCustomers(prisma, rows.map((r) => r.customerId), to.value, now);
      const counts: PreviewCounts = { UNKNOWN: 0, UNUSABLE_PHONE: 0, STOPPED: 0, REFUSED: 0, ALREADY_WITH_AGENT: 0, ELSEWHERE: 0, READY: 0 };
      for (const v of verdicts.values()) counts[v.kind]++;
      return { check: { fromName: source.name, toName: target.name, remaining, counts } };
    }
    const r = await moveRemaining(prisma, { actor: { id: session.user.id, canOverride }, fromAgentId: from.value, toAgentId: to.value, scope, limit, overrideReason: text(formData.get("overrideReason"), 300) || null, now });
    refresh();
    return { success: `Moved ${r.moved} of ${r.requested} numbers. ${r.moved < r.requested ? summary({ assigned: 0, moved: 0, overridden: r.overridden, skipped: r.skipped }) : ""}`.trim() };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

// -------------------------------------------------------------------------------------------------------------- top up

export async function topUpAction(agentId: string): Promise<AssignState> {
  const session = await requirePermission("assignments.run");
  const id = idField(agentId, "Agent");
  if (!id.ok) return { error: "Missing agent." };
  const r = await topUpAgent(prisma, id.value, session.user.id, new Date());
  refresh();
  revalidatePath("/admin/users");
  if ("error" in r) return { error: r.error };
  return { success: r.assigned > 0 ? `${r.assigned} numbers assigned.` : "Nothing to add: this agent already has today's full set (or there are no eligible numbers left)." };
}

// Used by the preview of "assign one": what would happen, without doing it.
export async function verdictForOne(customerId: string, agentId: string): Promise<{ label: string; reasons: string[]; elsewhere: string | null } | null> {
  await requirePermission("assignments.manual");
  const c = idField(customerId, "Customer");
  const a = idField(agentId, "Agent");
  if (!c.ok || !a.ok) return null;
  const v = (await checkCustomers(prisma, [c.value], a.value, new Date())).get(c.value);
  if (!v) return null;
  return { label: VERDICT_LABELS[v.kind], reasons: v.reasons.map((r) => r.label), elsewhere: v.elsewhere?.agentName ?? null };
}
