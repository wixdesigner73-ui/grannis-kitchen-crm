// Database side of the daily WhatsApp file (T17): who is a candidate, making the batch, sending, cancelling, removing a row,
// and the guard the old assignment engine uses. Every function takes a transaction client so the caller decides what is
// saved together. Permission checks and audit entries are in the actions that call these.

import type { Prisma } from "@/generated/prisma/client";
import { evaluateEligibility } from "@/lib/eligibility/evaluate";
import { loadEligibilityConfig, loadEligibilityInputs } from "@/lib/eligibility/load";
import { legacyDeliveryState } from "@/lib/etaps/legacy-state";
import { creditBatch, type CreditOrder, type CreditResult } from "@/lib/whatsapp/credit";
import { localFromE164 } from "@/lib/phone";
import { getSettings } from "@/lib/settings/store";
import { dateKeyToDbDate, daysBetweenDateKeys, karachiDateKey, todayDbDate, type DateKey } from "@/lib/time";
import { toCalendarData, canMakeFileOn } from "@/lib/whatsapp/calendar-data";
import { validateLayout, firstNameOf, type MessageFields, type WhatsappLayout } from "@/lib/whatsapp/layout";
import { planWhatsappFile, type Candidate, type FilePlan } from "@/lib/whatsapp/plan-file";
import type { CalendarData } from "@/lib/calendar";

type Db = Prisma.TransactionClient;

export async function loadOperatorCalendar(db: Db): Promise<CalendarData> {
  const [schedules, closures] = await Promise.all([db.dutySchedule.findMany({ where: { scope: "WHATSAPP" } }), db.calendarClosure.findMany({ where: { scope: "WHATSAPP" } })]);
  return toCalendarData(schedules, closures);
}

const countable = (o: { isReplacement: boolean; isSynthetic: boolean; state: string }) => !o.isReplacement && !o.isSynthetic && o.state !== "CANCELLED" && o.state !== "RETURNED";

// Everyone who may be messaged today and is due. Control-group customers are NOT removed here: they are ranked with
// everybody and marked afterwards, so the control group is chosen from the same pool as the messaged customers.
export async function findWhatsappCandidates(db: Db, now: Date): Promise<Candidate[]> {
  const config = await loadEligibilityConfig(db);
  const today = karachiDateKey(now);
  const pool = await db.customer.findMany({
    where: { phoneE164: { not: null }, phoneStatus: "VALID", blacklisted: false, orders: { some: { isTest: false, supersededById: null, voidedAt: null } } },
    select: { id: true },
    orderBy: { id: "asc" },
  });

  const out: Candidate[] = [];
  for (let i = 0; i < pool.length; i += 1000) {
    const inputs = await loadEligibilityInputs(db, pool.slice(i, i + 1000).map((c) => c.id), now, 0);
    for (const input of inputs.values()) {
      const result = evaluateEligibility(input, config, now, "WHATSAPP");
      if (!result.eligible || result.group !== "NORMAL" || !input.customer.phoneE164) continue;
      const sales = input.orders.filter(countable);
      const average = sales.length === 0 ? 0 : sales.reduce((sum, o) => sum + o.total, 0) / sales.length;
      const dueOn = result.due.dueOn;
      out.push({
        customerId: input.customer.id,
        phoneE164: input.customer.phoneE164,
        fullName: input.customer.name,
        dueOn,
        daysOverdue: dueOn ? Math.max(0, daysBetweenDateKeys(dueOn, today)) : 0,
        averageOrderValue: Math.round(average * 100) / 100,
        lastProduct: null,
      });
    }
  }
  return out;
}

// The latest real order's first product, for the "last product" column. Only looked up for the customers picked.
export async function lastProducts(db: Db, customerIds: readonly string[]): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  for (let i = 0; i < customerIds.length; i += 1000) {
    const ids = customerIds.slice(i, i + 1000);
    const orders = await db.order.findMany({
      where: { customerId: { in: ids }, isTest: false, isReplacement: false, isSynthetic: false, supersededById: null, voidedAt: null, state: { notIn: ["CANCELLED", "RETURNED"] } },
      select: { customerId: true, productsText: true, items: { select: { product: { select: { name: true } } }, take: 1 } },
      orderBy: { orderDate: "desc" },
    });
    for (const o of orders) {
      if (result.has(o.customerId)) continue;
      const first = (o.productsText ?? "").split(/[\n;|]/)[0]?.trim() || o.items[0]?.product.name;
      if (first) result.set(o.customerId, first.slice(0, 80));
    }
  }
  return result;
}

export type GenerateOutcome =
  | { ok: true; batchId: string; plan: Pick<FilePlan, "messageCount" | "controlCount" | "considered" | "cutByLimit"> }
  | { ok: false; error: string };

// Makes today's batch. Refuses on a day the operator is off, or when a live batch for the day already exists.
export async function generateBatch(db: Db, now: Date, actorId: string): Promise<GenerateOutcome> {
  const day = karachiDateKey(now);
  const can = canMakeFileOn(day, await loadOperatorCalendar(db));
  if (!can.ok) return { ok: false, error: can.reason };

  const existing = await db.whatsappBatch.findUnique({ where: { activeKey: day }, select: { id: true } });
  if (existing) return { ok: false, error: "Today's file was already made. Open it from the list below. To make it again, cancel it first (only possible before it is sent)." };

  const s = await getSettings(["WHATSAPP_CONTROL_PCT", "WHATSAPP_DAILY_MAX", "WHATSAPP_FILE_LAYOUT"], db);
  const layout = validateLayout(s.WHATSAPP_FILE_LAYOUT);
  if (!layout.ok) return { ok: false, error: `The file layout is not valid: ${layout.error}` };

  const candidates = await findWhatsappCandidates(db, now);
  const plan = planWhatsappFile(candidates, { controlPercent: s.WHATSAPP_CONTROL_PCT as number, max: s.WHATSAPP_DAILY_MAX as number });
  const products = await lastProducts(db, plan.items.map((i) => i.candidate.customerId));

  const batch = await db.whatsappBatch.create({
    data: {
      forDate: dateKeyToDbDate(day),
      activeKey: day,
      layout: layout.value as unknown as Prisma.InputJsonValue,
      fileFormat: layout.value.format,
      messageCount: plan.messageCount,
      controlCount: plan.controlCount,
      generatedById: actorId,
    },
    select: { id: true },
  });
  if (plan.items.length > 0) {
    await db.whatsappBatchItem.createMany({
      data: plan.items.map((item) => {
        const c = item.candidate;
        const fields: MessageFields = {
          phoneE164: c.phoneE164,
          phoneLocal: localFromE164(c.phoneE164) ?? c.phoneE164,
          firstName: firstNameOf(c.fullName),
          fullName: c.fullName,
          customerId: c.customerId,
          lastProduct: products.get(c.customerId) ?? null,
          dueOn: c.dueOn,
        };
        return { batchId: batch.id, customerId: c.customerId, phoneE164: c.phoneE164, position: item.position, isControl: item.isControl, fields: fields as unknown as Prisma.InputJsonValue };
      }),
    });
  }
  return { ok: true, batchId: batch.id, plan: { messageCount: plan.messageCount, controlCount: plan.controlCount, considered: plan.considered, cutByLimit: plan.cutByLimit } };
}

// The rows that go into the file: not control, not removed, in order.
export async function fileRows(db: Db, batchId: string): Promise<{ layout: WhatsappLayout; forDate: DateKey; rows: MessageFields[] } | null> {
  const batch = await db.whatsappBatch.findUnique({ where: { id: batchId }, select: { layout: true, forDate: true } });
  if (!batch) return null;
  const layout = validateLayout(batch.layout);
  if (!layout.ok) return null;
  const items = await db.whatsappBatchItem.findMany({ where: { batchId, isControl: false, removedAt: null }, select: { fields: true }, orderBy: { position: "asc" } });
  return { layout: layout.value, forDate: batch.forDate.toISOString().slice(0, 10) as DateKey, rows: items.map((i) => i.fields as unknown as MessageFields) };
}

export type BatchChange = { ok: true } | { ok: false; error: string };

export async function markBatchSent(db: Db, batchId: string, actorId: string, now: Date): Promise<BatchChange & { sentCount?: number }> {
  const batch = await db.whatsappBatch.findUnique({ where: { id: batchId }, select: { status: true } });
  if (!batch) return { ok: false, error: "That file was not found." };
  if (batch.status !== "GENERATED") return { ok: false, error: batch.status === "SENT" ? "This file is already marked as sent." : "This file was cancelled." };
  const sentCount = await db.whatsappBatchItem.count({ where: { batchId, isControl: false, removedAt: null } });
  const done = await db.whatsappBatch.updateMany({ where: { id: batchId, status: "GENERATED" }, data: { status: "SENT", sentAt: now, sentById: actorId, sentCount } });
  if (done.count !== 1) return { ok: false, error: "This file was just changed by someone else. Reload the page." };
  return { ok: true, sentCount };
}

export async function cancelBatch(db: Db, batchId: string, actorId: string, note: string, now: Date): Promise<BatchChange> {
  const done = await db.whatsappBatch.updateMany({ where: { id: batchId, status: "GENERATED" }, data: { status: "CANCELLED", activeKey: null, cancelledAt: now, cancelledById: actorId, cancelNote: note } });
  return done.count === 1 ? { ok: true } : { ok: false, error: "Only a file that has not been sent can be cancelled." };
}

export async function removeBatchItem(db: Db, itemId: string, actorId: string, reason: string, now: Date): Promise<BatchChange & { customerId?: string; batchId?: string }> {
  const item = await db.whatsappBatchItem.findUnique({ where: { id: itemId }, select: { id: true, batchId: true, customerId: true, isControl: true, removedAt: true, batch: { select: { status: true } } } });
  if (!item) return { ok: false, error: "That row was not found." };
  if (item.batch.status !== "GENERATED") return { ok: false, error: "A row can be removed only before the file is sent." };
  if (item.isControl) return { ok: false, error: "Control-group customers are not in the file." };
  if (item.removedAt) return { ok: false, error: "That row was already removed." };
  await db.whatsappBatchItem.update({ where: { id: itemId }, data: { removedAt: now, removedById: actorId, removeReason: reason } });
  const remaining = await db.whatsappBatchItem.count({ where: { batchId: item.batchId, isControl: false, removedAt: null } });
  await db.whatsappBatch.update({ where: { id: item.batchId }, data: { messageCount: remaining } });
  return { ok: true, customerId: item.customerId, batchId: item.batchId };
}

// The old assignment engine must not also call someone who is in today's file (WHATSAPP_MODE on only).
export async function customersInTodaysFile(db: Db, now: Date): Promise<string[]> {
  const rows = await db.whatsappBatchItem.findMany({ where: { isControl: false, removedAt: null, batch: { activeKey: { not: null }, forDate: todayDbDate(now) } }, select: { customerId: true } });
  return rows.map((r) => r.customerId);
}

// What a SENT batch earned: orders from the messaged customers inside the credit window, plus the control group over the
// same window. Calculated from the orders each time; nothing is stored.
export async function batchResults(db: Db, batch: { id: string; sentAt: Date }, creditDays: number): Promise<CreditResult> {
  const items = await db.whatsappBatchItem.findMany({ where: { batchId: batch.id }, select: { customerId: true, isControl: true, removedAt: true } });
  const ids = items.map((i) => i.customerId);
  const end = new Date(batch.sentAt.getTime() + creditDays * 86_400_000);
  const orders: CreditOrder[] = [];
  for (let i = 0; i < ids.length; i += 1000) {
    const rows = await db.order.findMany({
      where: { customerId: { in: ids.slice(i, i + 1000) }, supersededById: null, isTest: false, voidedAt: null, orderDate: { gt: batch.sentAt, lte: end } },
      select: { customerId: true, orderDate: true, totalAmount: true, channel: true, state: true, invoiceNo: true, deliveryStatus: true, isReplacement: true, isSynthetic: true, source: true },
    });
    for (const o of rows) {
      orders.push({
        customerId: o.customerId,
        orderDate: o.orderDate,
        total: Number(o.totalAmount),
        channel: o.channel,
        state: o.invoiceNo ? o.state : legacyDeliveryState(o.deliveryStatus),
        isReplacement: o.isReplacement,
        isSynthetic: o.isSynthetic || o.source === "SEED",
      });
    }
  }
  return creditBatch({ items: items.map((i) => ({ customerId: i.customerId, isControl: i.isControl, removed: !!i.removedAt })), sentAt: batch.sentAt, orders, creditDays });
}
