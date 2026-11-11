// Database side of the eligibility rules: gathers one customer's facts for evaluateEligibility, and the store-wide
// median gap between orders that is shown next to the "first reorder after" setting. Read-only.

import type { Prisma } from "@/generated/prisma/client";
import type { EligibilityConfig, EligibilityInput } from "@/lib/eligibility/types";
import { legacyDeliveryState } from "@/lib/etaps/legacy-state";
import { normalizePhone } from "@/lib/phone";
import { isControlGroup } from "@/lib/whatsapp/control-group";
import { getSettings, isSwitchOn } from "@/lib/settings/store";
import { isStaleInProgress } from "@/lib/history/rules";
import { dbDateToDateKey, karachiDateKey, todayDbDate } from "@/lib/time";

type Db = Prisma.TransactionClient;

export async function loadEligibilityConfig(db: Db): Promise<EligibilityConfig> {
  const s = await getSettings(["RECENT_ORDER_DAYS", "RECENTLY_CALLED_DAYS", "FINAL_STATUS_BUFFER_DAYS", "FIRST_REORDER_DAYS", "WHATSAPP_MIN_GAP_DAYS"], db);
  return {
    recentOrderDays: s.RECENT_ORDER_DAYS as number,
    recentlyCalledDays: s.RECENTLY_CALLED_DAYS as number,
    finalStatusBufferDays: s.FINAL_STATUS_BUFFER_DAYS as number,
    firstReorderDays: s.FIRST_REORDER_DAYS as number,
    whatsappMinGapDays: s.WHATSAPP_MIN_GAP_DAYS as number,
    pendingSalesMode: await isSwitchOn("PENDING_SALES_MODE", db),
  };
}

// Finds a customer by the phone number typed in any common spelling.
export async function findCustomerByPhone(db: Db, typed: string): Promise<{ id: string } | null> {
  const phone = normalizePhone(typed);
  if (phone.status !== "VALID") return null;
  return db.customer.findFirst({ where: { OR: [{ phoneE164: phone.e164 }, { phone: phone.local }] }, select: { id: true } });
}

// The facts for many customers at once (the WhatsApp list looks at every customer). Chunks of 1000 keep each query small.
// controlPercent is the control group share used to set controlGroup (the WhatsApp list passes 0 and marks the control
// group itself, because control customers are still recorded in the batch).
export async function loadEligibilityInputs(db: Db, customerIds: readonly string[], now: Date, controlPercent = 0): Promise<Map<string, EligibilityInput>> {
  const out = new Map<string, EligibilityInput>();
  const today = todayDbDate(now);
  const dayKey = karachiDateKey(now);
  const staleDays = (await getSettings(["STALE_ORDER_DAYS"], db)).STALE_ORDER_DAYS as number;
  for (let i = 0; i < customerIds.length; i += 1000) {
    const ids = customerIds.slice(i, i + 1000);
    const customers = await db.customer.findMany({
      where: { id: { in: ids } },
      select: { id: true, name: true, phoneStatus: true, phoneE164: true, callPausedUntil: true, whatsappPausedUntil: true, pauseReasonKey: true, blacklisted: true, updatedAt: true },
    });
    const phones = customers.map((c) => c.phoneE164).filter((p): p is string => !!p);
    const [stop, orders, calls, importedCalls, tests, agentList, excluded, sent, inBatch] = await Promise.all([
      db.stopListEntry.findMany({ where: { customerId: { in: ids }, clearedAt: null }, select: { customerId: true, reason: true, addedAt: true, note: true }, orderBy: { addedAt: "asc" } }),
      db.order.findMany({
        where: { customerId: { in: ids }, supersededById: null, isTest: false, voidedAt: null },
        select: { id: true, customerId: true, orderDate: true, state: true, isReplacement: true, isSynthetic: true, source: true, deliveredAt: true, totalAmount: true, channel: true, invoiceNo: true, deliveryStatus: true },
        orderBy: { orderDate: "desc" },
      }),
      db.callLog.findMany({ where: { customerId: { in: ids } }, select: { customerId: true, createdAt: true, outcomeKey: true, result: true }, orderBy: { createdAt: "desc" } }),
      db.importedCall.findMany({ where: { customerId: { in: ids } }, select: { customerId: true, calledAt: true, result: true, direction: true }, orderBy: { calledAt: "desc" } }),
      db.testPhone.findMany({ where: { phoneE164: { in: phones } }, select: { phoneE164: true } }),
      db.dailyAssignment.findMany({ where: { customerId: { in: ids }, status: "PENDING", assignDate: today }, select: { customerId: true } }),
      db.whatsappExclusion.findMany({ where: { customerId: { in: ids }, removedAt: null }, select: { customerId: true, label: true, addedAt: true } }),
      db.$queryRaw<{ customerId: string; sentAt: Date }[]>`
        SELECT i."customerId", max(b."sentAt") AS "sentAt" FROM "WhatsappBatchItem" i JOIN "WhatsappBatch" b ON b."id" = i."batchId"
        WHERE b."status" = 'SENT' AND NOT i."isControl" AND i."removedAt" IS NULL AND i."customerId" = ANY(${ids})
        GROUP BY i."customerId"`,
      db.whatsappBatchItem.findMany({ where: { customerId: { in: ids }, isControl: false, removedAt: null, batch: { activeKey: { not: null }, forDate: today } }, select: { customerId: true } }),
    ]);

    const by = <T extends { customerId: string }>(rows: T[]) => {
      const m = new Map<string, T[]>();
      for (const r of rows) (m.get(r.customerId) ?? m.set(r.customerId, []).get(r.customerId)!).push(r);
      return m;
    };
    const stopBy = by(stop);
    const ordersBy = by(orders);
    const callsBy = by(calls);
    const importedBy = by(importedCalls);
    const testSet = new Set(tests.map((t) => t.phoneE164));
    const agentSet = new Set(agentList.map((a) => a.customerId));
    const exclBy = new Map(excluded.map((e) => [e.customerId, e]));
    const sentBy = new Map(sent.map((r) => [r.customerId, r.sentAt]));
    const batchSet = new Set(inBatch.map((r) => r.customerId));
    const notSunday = new Date(now.getTime() + 5 * 3_600_000).getUTCDay() !== 0;

    for (const customer of customers) {
      const stopRows = stopBy.get(customer.id) ?? [];
      const excl = exclBy.get(customer.id);
      out.set(customer.id, {
        customer: { id: customer.id, name: customer.name, phoneStatus: customer.phoneStatus, phoneE164: customer.phoneE164, isTestPhone: !!customer.phoneE164 && testSet.has(customer.phoneE164), controlGroup: isControlGroup(customer.id, controlPercent) },
        // a customer blacklisted in the old list who has no Stop list entry yet (the rules are not on) is still blocked
        stopEntries:
          stopRows.length === 0 && customer.blacklisted
            ? [{ reason: "DONT_CALL_AGAIN" as const, addedAt: customer.updatedAt, note: "from the old blacklist" }]
            : stopRows.map((e) => ({ reason: e.reason, addedAt: e.addedAt, note: e.note })),
        pendingSales: [], // the pending-sales table arrives with T10
        orders: (ordersBy.get(customer.id) ?? []).flatMap((o) => {
          const state = o.invoiceNo ? o.state : legacyDeliveryState(o.deliveryStatus);
          // an order still shipped / open long after its date was never updated: shipped counts as delivered, open is ignored
          if (isStaleInProgress({ state, orderDate: o.orderDate }, dayKey, staleDays)) return state === "OPEN" ? [] : [{ ...o, staleDelivered: true }];
          return [{ ...o, staleDelivered: false }];
        }).map((o) => ({
          id: o.id,
          orderDate: o.orderDate,
          // an older order has no etaps state: its delivery text stands in for it (as in the customer totals)
          state: o.staleDelivered ? ("DELIVERED" as const) : o.invoiceNo ? o.state : legacyDeliveryState(o.deliveryStatus),
          isReplacement: o.isReplacement,
          isSynthetic: o.isSynthetic || o.source === "SEED",
          deliveredAt: o.deliveredAt,
          total: Number(o.totalAmount),
          channel: o.channel,
          invoiceNo: o.invoiceNo,
        })),
        calls: [
          ...(callsBy.get(customer.id) ?? []).map((c) => ({ at: c.createdAt, outcomeKey: c.outcomeKey, result: c.result, voided: false })),
          // T-HISTORY: calls from the etaps call log (results only; they do not touch the agents' dashboards)
          ...(importedBy.get(customer.id) ?? []).map((c) => ({ at: c.calledAt, outcomeKey: "IMPORTED", result: c.result, voided: false })),
        ],
        pauses: {
          callUntil: customer.callPausedUntil ? dbDateToDateKey(customer.callPausedUntil) : null,
          whatsappUntil: customer.whatsappPausedUntil ? dbDateToDateKey(customer.whatsappPausedUntil) : null,
          reasonKey: customer.pauseReasonKey,
        },
        today: { inAgentList: agentSet.has(customer.id) && notSunday, inWhatsappList: batchSet.has(customer.id) },
        ownership: null, // customer ownership arrives with T12
        whatsappExcluded: excl ? { label: excl.label, since: excl.addedAt } : null,
        lastWhatsappSentAt: sentBy.get(customer.id) ?? null,
      });
    }
  }
  return out;
}

export async function loadEligibilityInput(db: Db, customerId: string, now: Date): Promise<EligibilityInput | null> {
  const { WHATSAPP_CONTROL_PCT } = await getSettings(["WHATSAPP_CONTROL_PCT"], db);
  return (await loadEligibilityInputs(db, [customerId], now, WHATSAPP_CONTROL_PCT as number)).get(customerId) ?? null;
}

// The store-wide median number of days between purchases, over customers with two or more purchases. Counts only real
// purchases (no tests, replacements, the older "Ordered" call orders, superseded, cancelled or returned orders) and
// treats orders less than 24 hours apart as one purchase, like the reorder timing does.
export async function loadMedianReorderGap(db: Db): Promise<{ medianDays: number | null; gaps: number; customers: number }> {
  const rows = await db.$queryRaw<{ median: number | null; gaps: bigint; customers: bigint }[]>`
    WITH o AS (
      SELECT "customerId", "orderDate" FROM "Order"
      WHERE "supersededById" IS NULL AND "voidedAt" IS NULL AND NOT "isTest" AND NOT "isReplacement" AND "source" <> 'SEED'
        AND "state" NOT IN ('CANCELLED', 'RETURNED')
        AND upper("deliveryStatus") NOT LIKE '%CANCEL%' AND upper("deliveryStatus") NOT LIKE '%RETURN%'
    ), g AS (
      SELECT "customerId", "orderDate" - lag("orderDate") OVER (PARTITION BY "customerId" ORDER BY "orderDate") AS gap FROM o
    )
    SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM gap) / 86400) AS median, count(*) AS gaps, count(DISTINCT "customerId") AS customers
    FROM g WHERE gap >= interval '24 hours'`;
  const r = rows[0];
  return { medianDays: r?.median === null || r?.median === undefined ? null : Math.round(Number(r.median)), gaps: Number(r?.gaps ?? 0), customers: Number(r?.customers ?? 0) };
}
