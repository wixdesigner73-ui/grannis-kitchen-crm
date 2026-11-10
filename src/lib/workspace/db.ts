// Database side of the call workspace (requirements 7B): builds the agent's list, the data for one customer's popup,
// and the search. Reading only; the call itself is saved by recordCallOutcome (src/lib/actions/calls.ts).

import type { Prisma } from "@/generated/prisma/client";
import { LEAD_CATEGORY_LABELS } from "@/lib/assignment";
import { dbDateToDateKey, formatKarachi, karachiDayRange, todayDateKey } from "@/lib/time";
import { buildBadges } from "@/lib/workspace/badges";
import { hardBlock } from "@/lib/workspace/block";
import { orderQueue, type QueueRow } from "@/lib/workspace/queue";
import { reasonLine } from "@/lib/workspace/reason";
import { parseSearch } from "@/lib/workspace/search";
import type { OpenResult, PopupData, QueueEntry, SearchHit, SearchResult } from "@/lib/workspace/types";

type Db = Prisma.TransactionClient;

// ---- the list ---------------------------------------------------------------------------------------------------------

type ListCustomer = {
  name: string;
  phone: string;
  priorityScore: number | null;
  averageReorderDays: number | null;
  lastOrderDate: Date | null;
  currentStatus: { label: string };
  lastCallOutcome: string | null;
};
export type ListAssignment = { customerId: string; assignDate: Date; leadCategory: string; skippedAt: Date | null; customer: ListCustomer };

const shortDay = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

// The agent's list in the order the system decides: callbacks due, carried forward, today's; skipped numbers last.
// `carried` and `today` are the assignments the agent page already loaded (so the carry-forward rules are applied once).
export async function buildQueue(
  db: Db,
  input: { agentId: string; now: Date; carried: readonly ListAssignment[]; today: readonly ListAssignment[]; statusKey?: string }
): Promise<QueueEntry[]> {
  const { start, end } = karachiDayRange(todayDateKey(input.now));
  const callbacks = await db.callback.findMany({
    where: { agentId: input.agentId, completed: false, cancelledAt: null, dueDate: { lt: end }, customer: { blacklisted: false, ...(input.statusKey ? { currentStatusKey: input.statusKey } : {}) } },
    select: {
      dueDate: true,
      customer: {
        select: { id: true, name: true, phone: true, priorityScore: true, averageReorderDays: true, lastOrderDate: true, lastCallOutcome: true, currentStatus: { select: { label: true } } },
      },
    },
  });

  type Meta = { entry: Omit<QueueEntry, "group" | "skipped" | "reason">; callbackDueAt: Date | null; carriedFrom: string | null; averageReorderDays: number | null; lastOrderDate: Date | null; leadCategoryLabel: string | null };
  const meta = new Map<string, Meta>();
  const rows: QueueRow[] = [];
  const add = (customerId: string, c: ListCustomer, group: QueueRow["group"], extra: Partial<Meta>, skippedAt: Date | null) => {
    rows.push({ customerId, group, priority: c.priorityScore ?? 0, skippedAt: skippedAt && skippedAt >= start ? skippedAt : null });
    const have = meta.get(customerId);
    meta.set(customerId, {
      entry: { customerId, name: c.name, phone: c.phone, statusLabel: c.currentStatus.label, lastOutcome: c.lastCallOutcome },
      callbackDueAt: null, carriedFrom: null, averageReorderDays: c.averageReorderDays, lastOrderDate: c.lastOrderDate, leadCategoryLabel: null,
      ...have, ...extra,
    });
  };
  for (const cb of callbacks) add(cb.customer.id, cb.customer, "CALLBACK", { callbackDueAt: cb.dueDate }, null);
  for (const a of input.carried) add(a.customerId, a.customer, "CARRIED", { carriedFrom: shortDay(a.assignDate), leadCategoryLabel: LEAD_CATEGORY_LABELS[a.leadCategory] ?? a.leadCategory }, a.skippedAt);
  for (const a of input.today) add(a.customerId, a.customer, "TODAY", { leadCategoryLabel: LEAD_CATEGORY_LABELS[a.leadCategory] ?? a.leadCategory }, a.skippedAt);

  return orderQueue(rows).map((row) => {
    const m = meta.get(row.customerId)!;
    return {
      ...m.entry,
      group: row.group,
      skipped: row.skippedAt !== null,
      reason: reasonLine({ group: row.group, now: input.now, callbackDueAt: m.callbackDueAt, carriedFrom: m.carriedFrom, averageReorderDays: m.averageReorderDays, lastOrderDate: m.lastOrderDate, leadCategoryLabel: m.leadCategoryLabel }),
    };
  });
}

// ---- one customer's popup ----------------------------------------------------------------------------------------------

const CHANNEL_LABELS: Record<string, string> = { WEBSITE: "Website", CALL: "Call", CSR: "Call", WHATSAPP: "WhatsApp", UNKNOWN: "-" };

export async function loadPopup(db: Db, input: { customerId: string; meId: string; source: "list" | "search"; now: Date }): Promise<OpenResult> {
  const { customerId, meId, source, now } = input;
  const today = todayDateKey(now);
  const [customer, statuses, assignments, activeStop, callback] = await Promise.all([
    db.customer.findUnique({
      where: { id: customerId },
      select: {
        id: true, name: true, phone: true, blacklisted: true, callPausedUntil: true, averageReorderDays: true, lastOrderDate: true,
        assignedAgentId: true, assignedAgent: { select: { name: true } },
        orders: {
          orderBy: { orderDate: "desc" },
          select: {
            id: true, orderDate: true, createdAt: true, totalAmount: true, deliveryStatus: true, state: true, channel: true, source: true, voidedAt: true,
            items: { select: { productId: true, quantity: true, product: { select: { name: true } } } },
          },
        },
        callLogs: {
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: 100,
          select: {
            id: true, createdAt: true, outcomeKey: true, notes: true, originalOutcomeKey: true, correctedAt: true,
            agent: { select: { name: true } }, correctedBy: { select: { name: true } },
          },
        },
      },
    }),
    db.statusRule.findMany({ select: { key: true, label: true } }),
    db.dailyAssignment.findMany({ where: { customerId, agentId: meId }, orderBy: { createdAt: "desc" }, take: 5, select: { status: true, createdAt: true, assignDate: true, leadCategory: true } }),
    db.stopListEntry.findFirst({ where: { customerId, clearedAt: null }, select: { reason: true } }),
    // a callback that is due is a reason to call even when the number has no daily assignment
    db.callback.findFirst({ where: { customerId, agentId: meId, completed: false, cancelledAt: null }, orderBy: { dueDate: "asc" }, select: { dueDate: true } }),
  ]);
  if (!customer) return { ok: false, error: "Customer not found." };
  const label = new Map(statuses.map((s) => [s.key, s.label]));

  const pending = assignments.find((a) => a.status === "PENDING") ?? null;
  const listedAt = pending?.createdAt ?? null;
  // "ordered since the list was made": a live order recorded after the number was listed and not an old order imported late
  const orderedSinceListed = listedAt
    ? customer.orders.some((o) => !o.voidedAt && o.createdAt > listedAt && o.orderDate.getTime() >= listedAt.getTime() - 86_400_000)
    : false;
  const block = hardBlock({
    context: source === "search" ? "SEARCH" : "LIST",
    blacklisted: customer.blacklisted,
    activeStopReason: activeStop?.reason ?? null,
    pausedUntil: customer.callPausedUntil ? dbDateToDateKey(customer.callPausedUntil) : null,
    today,
    orderedSinceListed,
    assignmentState: pending || callback ? "PENDING" : assignments.some((a) => a.status === "COMPLETED") ? "COMPLETED" : "NONE",
  });
  if (block) return { ok: false, blocked: true, name: customer.name, message: block };

  const live = customer.orders.filter((o) => !o.voidedAt);
  const lastOrder = live[0] ?? null;
  const badges = buildBadges({
    now,
    lastOrderReturned: !!lastOrder && (lastOrder.state === "RETURNED" || lastOrder.deliveryStatus.toUpperCase() === "RETURNED"),
    complaintCallDates: customer.callLogs.filter((c) => c.outcomeKey === "COMPLAINT").map((c) => c.createdAt),
    assignedAgentId: customer.assignedAgentId,
    assignedAgentName: customer.assignedAgent?.name ?? null,
    meId,
  });
  const dayStart = karachiDayRange(today).start;
  const oldest = assignments.find((a) => a.status === "PENDING");
  const data: PopupData = {
    customerId: customer.id,
    name: customer.name,
    phone: customer.phone,
    reason: reasonLine({
      group: callback ? "CALLBACK" : source === "search" && !pending ? "SEARCH" : oldest && oldest.assignDate < dayStart ? "CARRIED" : "TODAY",
      now,
      callbackDueAt: callback?.dueDate ?? null,
      carriedFrom: oldest && oldest.assignDate < dayStart ? shortDay(oldest.assignDate) : null,
      averageReorderDays: customer.averageReorderDays,
      lastOrderDate: customer.lastOrderDate,
      leadCategoryLabel: oldest ? (LEAD_CATEGORY_LABELS[oldest.leadCategory] ?? oldest.leadCategory) : null,
    }),
    badges,
    orders: customer.orders.map((o) => ({
      id: o.id,
      dateText: o.orderDate.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Karachi" }),
      amount: Number(o.totalAmount),
      status: o.state !== "UNMAPPED" ? o.state.charAt(0) + o.state.slice(1).toLowerCase() : o.deliveryStatus.charAt(0).toUpperCase() + o.deliveryStatus.slice(1).toLowerCase(),
      channel: o.channel === "UNKNOWN" && o.source === "SEED" ? "Call" : (CHANNEL_LABELS[o.channel] ?? "-"),
      voided: !!o.voidedAt,
      items: o.items.map((i) => ({ name: i.product.name, quantity: i.quantity })),
    })),
    calls: customer.callLogs.map((c) => ({
      id: c.id,
      dateText: formatKarachi(c.createdAt),
      outcomeLabel: label.get(c.outcomeKey) ?? c.outcomeKey,
      notes: c.notes,
      agentName: c.agent.name,
      correctionText: c.correctedAt ? `Corrected by ${c.correctedBy?.name ?? "a manager"} from ${label.get(c.originalOutcomeKey ?? "") ?? c.originalOutcomeKey ?? "?"}` : null,
    })),
    lastOrderItems: lastOrder ? lastOrder.items.map((i) => ({ productId: i.productId, quantity: i.quantity })) : [],
  };
  return { ok: true, data };
}

// ---- search ------------------------------------------------------------------------------------------------------------

export async function searchCustomers(db: Db, input: { meId: string; text: string; now: Date }): Promise<SearchResult> {
  const q = parseSearch(input.text);
  if (q.kind === "EMPTY") return { ok: true, hits: [], hint: "Type at least 2 letters of a name, 3 digits of a number, or a whole phone number." };
  const { start } = karachiDayRange(todayDateKey(input.now));
  const mineWhere: Prisma.CustomerWhereInput = {
    OR: [
      { dailyAssignments: { some: { agentId: input.meId, OR: [{ status: "PENDING" }, { completedAt: { gte: start } }] } } },
      { assignedAgentId: input.meId },
    ],
  };
  const textWhere: Prisma.CustomerWhereInput =
    q.kind === "NAME"
      ? { name: { contains: q.text, mode: "insensitive" } }
      : q.kind === "PARTIAL_PHONE"
        ? { OR: [{ phoneE164: { contains: q.tail } }, { phone: { contains: q.tail } }] }
        : { OR: [{ phoneE164: q.e164 }, { phone: q.local }] };
  const pick = { id: true, name: true, phone: true, assignedAgentId: true, assignedAgent: { select: { name: true } } } as const;

  const mine = await db.customer.findMany({ where: { AND: [mineWhere, textWhere] }, select: pick, orderBy: { name: "asc" }, take: 20 });
  const hits: SearchHit[] = mine.map((c) => ({ customerId: c.id, name: c.name, phone: c.phone, mine: true, note: "On your numbers" }));

  let hint: string | null = null;
  if (q.kind === "PHONE") {
    // a whole phone number can also find a customer who is not on this agent's list (requirements 7B)
    const seen = new Set(mine.map((c) => c.id));
    const others = await db.customer.findMany({ where: textWhere, select: pick, take: 5 });
    for (const c of others) {
      if (seen.has(c.id)) continue;
      hits.push({ customerId: c.id, name: c.name, phone: c.phone, mine: false, note: c.assignedAgent ? `Not on your numbers - owned by ${c.assignedAgent.name}` : "Not on your numbers" });
    }
  } else if (hits.length === 0) {
    hint = "Nothing on your own numbers. To find any other customer, type the whole phone number.";
  }
  if (q.kind === "PHONE" && hits.length === 0) hint = "No customer has that phone number.";
  return { ok: true, hits, hint };
}
