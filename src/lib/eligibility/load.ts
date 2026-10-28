// Database side of the eligibility rules: gathers one customer's facts for evaluateEligibility, and the store-wide
// median gap between orders that is shown next to the "first reorder after" setting. Read-only.

import type { Prisma } from "@/generated/prisma/client";
import type { EligibilityConfig, EligibilityInput } from "@/lib/eligibility/types";
import { legacyDeliveryState } from "@/lib/etaps/legacy-state";
import { normalizePhone } from "@/lib/phone";
import { getSettings, isSwitchOn } from "@/lib/settings/store";
import { dbDateToDateKey, todayDbDate } from "@/lib/time";

type Db = Prisma.TransactionClient;

export async function loadEligibilityConfig(db: Db): Promise<EligibilityConfig> {
  const s = await getSettings(["RECENT_ORDER_DAYS", "RECENTLY_CALLED_DAYS", "FINAL_STATUS_BUFFER_DAYS", "FIRST_REORDER_DAYS"], db);
  return {
    recentOrderDays: s.RECENT_ORDER_DAYS as number,
    recentlyCalledDays: s.RECENTLY_CALLED_DAYS as number,
    finalStatusBufferDays: s.FINAL_STATUS_BUFFER_DAYS as number,
    firstReorderDays: s.FIRST_REORDER_DAYS as number,
    pendingSalesMode: await isSwitchOn("PENDING_SALES_MODE", db),
  };
}

// Finds a customer by the phone number typed in any common spelling.
export async function findCustomerByPhone(db: Db, typed: string): Promise<{ id: string } | null> {
  const phone = normalizePhone(typed);
  if (phone.status !== "VALID") return null;
  return db.customer.findFirst({ where: { OR: [{ phoneE164: phone.e164 }, { phone: phone.local }] }, select: { id: true } });
}

export async function loadEligibilityInput(db: Db, customerId: string, now: Date): Promise<EligibilityInput | null> {
  const customer = await db.customer.findUnique({
    where: { id: customerId },
    select: { id: true, name: true, phoneStatus: true, phoneE164: true, callPausedUntil: true, whatsappPausedUntil: true, pauseReasonKey: true, blacklisted: true, updatedAt: true },
  });
  if (!customer) return null;

  const [stop, orders, calls, test, agentList] = await Promise.all([
    db.stopListEntry.findMany({ where: { customerId, clearedAt: null }, select: { reason: true, addedAt: true, note: true }, orderBy: { addedAt: "asc" } }),
    db.order.findMany({
      where: { customerId, supersededById: null, isTest: false },
      select: { id: true, orderDate: true, state: true, isReplacement: true, isSynthetic: true, source: true, deliveredAt: true, totalAmount: true, channel: true, invoiceNo: true, deliveryStatus: true },
      orderBy: { orderDate: "desc" },
    }),
    db.callLog.findMany({ where: { customerId }, select: { createdAt: true, outcomeKey: true, result: true }, orderBy: { createdAt: "desc" } }),
    customer.phoneE164 ? db.testPhone.findUnique({ where: { phoneE164: customer.phoneE164 } }) : Promise.resolve(null),
    db.dailyAssignment.count({ where: { customerId, status: "PENDING", assignDate: todayDbDate(now) } }),
  ]);

  return {
    customer: { id: customer.id, name: customer.name, phoneStatus: customer.phoneStatus, phoneE164: customer.phoneE164, isTestPhone: !!test, controlGroup: false },
    // a customer blacklisted in the old list who has no Stop list entry yet (the rules are not on) is still blocked
    stopEntries: stop.length === 0 && customer.blacklisted ? [{ reason: "DONT_CALL_AGAIN" as const, addedAt: customer.updatedAt, note: "from the old blacklist" }] : stop,
    pendingSales: [], // the pending-sales table arrives with T10
    orders: orders.map((o) => ({
      id: o.id,
      orderDate: o.orderDate,
      // an older order has no etaps state: its delivery text stands in for it (as in the customer totals)
      state: o.invoiceNo ? o.state : legacyDeliveryState(o.deliveryStatus),
      isReplacement: o.isReplacement,
      isSynthetic: o.isSynthetic || o.source === "SEED",
      deliveredAt: o.deliveredAt,
      total: Number(o.totalAmount),
      channel: o.channel,
      invoiceNo: o.invoiceNo,
    })),
    calls: calls.map((c) => ({ at: c.createdAt, outcomeKey: c.outcomeKey, result: c.result, voided: false })),
    pauses: {
      callUntil: customer.callPausedUntil ? dbDateToDateKey(customer.callPausedUntil) : null,
      whatsappUntil: customer.whatsappPausedUntil ? dbDateToDateKey(customer.whatsappPausedUntil) : null,
      reasonKey: customer.pauseReasonKey,
    },
    today: { inAgentList: agentList > 0 && new Date(now.getTime() + 5 * 3_600_000).getUTCDay() !== 0, inWhatsappList: false }, // the WhatsApp list arrives with T17
    ownership: null, // customer ownership arrives with T12
  };
}

// The store-wide median number of days between purchases, over customers with two or more purchases. Counts only real
// purchases (no tests, replacements, the older "Ordered" call orders, superseded, cancelled or returned orders) and
// treats orders less than 24 hours apart as one purchase, like the reorder timing does.
export async function loadMedianReorderGap(db: Db): Promise<{ medianDays: number | null; gaps: number; customers: number }> {
  const rows = await db.$queryRaw<{ median: number | null; gaps: bigint; customers: bigint }[]>`
    WITH o AS (
      SELECT "customerId", "orderDate" FROM "Order"
      WHERE "supersededById" IS NULL AND NOT "isTest" AND NOT "isReplacement" AND "source" <> 'SEED'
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
