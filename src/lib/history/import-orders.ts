// T-HISTORY: imports ONE calendar month of staged orders. planOrdersMonth reads the database and decides everything
// (nothing is written); applyOrdersMonth writes it all in ONE transaction, so a month is either fully in or not at all,
// and running it again adds nothing (orders are keyed by invoice number; the month is recorded in HistoryImportChunk).
//
// What it does, in order: skips drafts / merged / duplicates; holds rows with an unusable phone or an unknown status
// word; ignores test orders; finds or creates the customer; lets an older CRM order without an invoice ADOPT the invoice
// number when it matches exactly (same phone, same Karachi day, same total, one-to-one: src/lib/etaps/adopt-legacy.ts);
// creates the remaining orders; pauses customers with a recent draft; recomputes the touched customers' totals; gives
// new customers their next contact date. Agent "Ordered" sales (SEED) are never changed: a match is only reported.
// Nothing existing is deleted or overwritten with a blank.

import { createHash } from "node:crypto";
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { writeAudit } from "@/lib/audit";
import { adoptLegacyOrders, legacyKind, type IncomingSale, type LegacyOrder } from "@/lib/etaps/adopt-legacy";
import { bulkInsertCustomers, deliveryStatusText, newId } from "@/lib/etaps/apply-upload";
import { chunksOf, recomputeLedgerTotals } from "@/lib/etaps/customer-totals";
import { replacementReason, testReason } from "@/lib/ledger/classify-order";
import { localFromE164 } from "@/lib/phone";
import { getSettings } from "@/lib/settings/store";
import { addCalendarDays, instantFromKarachi, type DateKey } from "@/lib/time";
import { classifyHistoryStatus, type HistoryState } from "@/lib/history/status";
import { draftBlockUntil, invoiceKind, laterDay } from "@/lib/history/rules";
import { readStaged, type StagedOrder } from "@/lib/history/stage";
import { tieBreak } from "@/lib/history/tie-break";

type Tx = Prisma.TransactionClient;

export type OrdersMonthContext = {
  stageDir: string;
  prefix: string;
  filename: string;
  fileSha256: string;
  exportedOn: DateKey; // the day the file was exported from etaps
  actorId: string | null;
};

export type NewOrder = {
  invoiceNo: string; phone: string; orderDate: Date; total: number; channel: "WEBSITE" | "UNKNOWN"; sourceRaw: string; statusRaw: string;
  state: HistoryState; isReplacement: boolean; productsText: string | null; itemsComplete: boolean; courier: string | null; payment: string | null;
};
type StatusUpdate = { id: string; statusRaw: string; state: HistoryState };

export type MonthPlan = {
  month: string;
  rowsRead: number;
  counts: {
    skippedDraft: number; skippedMerged: number; skippedDuplicate: number; heldInvalidPhone: number; heldStatusWord: number; test: number;
    toCreate: number; replacements: number; existingUnchanged: number; existingUpdated: number; phoneConflicts: number;
    adopted: number; tieBreakAdopted: number; seedMatched: number; supersededImported: number; ambiguousLegacy: number;
    newCustomers: number; customersTouched: number; draftPauses: number;
  };
  heldStatusWords: Record<string, number>;
  create: NewOrder[];
  updates: StatusUpdate[];
  adopt: { legacyOrderId: string; invoiceNo: string; statusRaw: string; state: HistoryState; channel: "WEBSITE" | "UNKNOWN"; sourceRaw: string; productsText: string | null; itemsComplete: boolean; courier: string | null; payment: string | null }[];
  supersede: { legacyOrderId: string; invoiceNo: string }[];
  seedMatchedIds: string[];
  ambiguousLegacyIds: string[];
  newCustomers: { phoneE164: string; name: string; city: string | null; address: string | null }[];
  customerIdsByPhone: Map<string, string>;
  draftPauses: Map<string, DateKey>; // phone -> day contact is allowed again
  planHash: string;
};

const endOfDay = (key: DateKey) => instantFromKarachi(addCalendarDays(key, 1), 0);

export async function planOrdersMonth(db: PrismaClient | Tx, ctx: OrdersMonthContext, month: string): Promise<MonthPlan> {
  const settings = await getSettings(["REPLACEMENT_LIMIT", "DRAFT_WINDOW_DAYS", "DRAFT_BLOCK_DAYS"], db);
  const testPhones = new Set((await db.testPhone.findMany({ select: { phoneE164: true } })).map((t) => t.phoneE164));

  // the later row of a repeated invoice wins
  const byInvoice = new Map<string, StagedOrder>();
  let rowsRead = 0;
  for await (const r of readStaged<StagedOrder>(ctx.stageDir, ctx.prefix, month)) { rowsRead++; byInvoice.set(r.inv, r); }

  const counts: MonthPlan["counts"] = {
    skippedDraft: 0, skippedMerged: 0, skippedDuplicate: 0, heldInvalidPhone: 0, heldStatusWord: 0, test: 0, toCreate: 0, replacements: 0,
    existingUnchanged: 0, existingUpdated: 0, phoneConflicts: 0, adopted: 0, tieBreakAdopted: 0, seedMatched: 0, supersededImported: 0, ambiguousLegacy: 0,
    newCustomers: 0, customersTouched: 0, draftPauses: 0,
  };
  const heldStatusWords: Record<string, number> = {};
  const drafts: StagedOrder[] = [];
  const kept: (NewOrder & { name: string | null; city: string | null; address: string | null })[] = [];

  for (const r of byInvoice.values()) {
    const status = classifyHistoryStatus(r.os, r.ss, r.ops);
    if (status.kind === "SKIP") {
      if (status.reason === "DRAFT") { counts.skippedDraft++; drafts.push(r); }
      else if (status.reason === "MERGED") counts.skippedMerged++;
      else counts.skippedDuplicate++;
      continue;
    }
    if (status.kind === "HELD") { counts.heldStatusWord++; heldStatusWords[status.word] = (heldStatusWords[status.word] ?? 0) + 1; continue; }
    if (!r.ph) { counts.heldInvalidPhone++; continue; }
    if (testReason({ phoneE164: r.ph, customerName: r.name, testPhones })) { counts.test++; continue; }
    const kind = invoiceKind(r.inv);
    kept.push({
      // sourceRaw is the same text the daily upload writes, so an overlapping daily file changes nothing
      invoiceNo: r.inv, phone: r.ph, orderDate: new Date(r.at), total: r.tot, channel: kind === "WEBSITE" ? "WEBSITE" : "UNKNOWN",
      sourceRaw: "etaps export", statusRaw: `${r.os} | ${r.ss} | ${r.ops}`, state: status.state,
      isReplacement: replacementReason({ total: r.tot, limit: settings.REPLACEMENT_LIMIT as number }) !== null,
      productsText: r.prod, itemsComplete: r.prod !== null && !/see more products/i.test(r.prod), courier: r.courier, payment: r.pay, name: r.name, city: r.city, address: r.addr,
    });
  }

  // existing orders with these invoices
  const existing = new Map<string, { id: string; phone: string | null; lastSeenAt: Date | null; state: string; statusRaw: string | null }>();
  for (const part of chunksOf(kept.map((k) => k.invoiceNo), 2000)) {
    const rows = await db.order.findMany({ where: { invoiceNo: { in: part } }, select: { id: true, invoiceNo: true, state: true, statusRaw: true, lastSeenAt: true, customer: { select: { phoneE164: true } } } });
    for (const o of rows) existing.set(o.invoiceNo!, { id: o.id, phone: o.customer.phoneE164, lastSeenAt: o.lastSeenAt, state: o.state, statusRaw: o.statusRaw });
  }
  const exportEnd = endOfDay(ctx.exportedOn);
  const updates: StatusUpdate[] = [];
  const fresh: typeof kept = [];
  for (const k of kept) {
    const e = existing.get(k.invoiceNo);
    if (!e) { fresh.push(k); continue; }
    if (e.phone !== k.phone) { counts.phoneConflicts++; continue; }
    const newer = !e.lastSeenAt || exportEnd.getTime() > e.lastSeenAt.getTime();
    if (newer && (e.state !== k.state || e.statusRaw !== k.statusRaw)) { updates.push({ id: e.id, statusRaw: k.statusRaw, state: k.state }); counts.existingUpdated++; }
    else counts.existingUnchanged++;
  }

  // customers
  const phones = [...new Set([...fresh.map((k) => k.phone), ...drafts.filter((d) => d.ph).map((d) => d.ph!)])];
  const customerIdsByPhone = new Map<string, string>();
  for (const part of chunksOf(phones, 3000)) {
    for (const c of await db.customer.findMany({ where: { phoneE164: { in: part } }, select: { id: true, phoneE164: true } })) customerIdsByPhone.set(c.phoneE164!, c.id);
  }
  // a stored local number that matches but has no E.164 (or another one) is still that customer
  const missing = phones.filter((p) => !customerIdsByPhone.has(p));
  for (const part of chunksOf(missing.map((p) => localFromE164(p)).filter((p): p is string => !!p), 3000)) {
    for (const c of await db.customer.findMany({ where: { phone: { in: part } }, select: { id: true, phone: true } })) {
      const e164 = missing.find((p) => localFromE164(p) === c.phone);
      if (e164) customerIdsByPhone.set(e164, c.id);
    }
  }
  const firstOf = new Map<string, (typeof kept)[number]>();
  for (const k of fresh) if (!customerIdsByPhone.has(k.phone) && !firstOf.has(k.phone)) firstOf.set(k.phone, k);
  const newCustomers = [...firstOf].map(([phoneE164, k]) => ({ phoneE164, name: k.name ?? `Customer ${phoneE164.slice(-4)}`, city: k.city, address: k.address }));
  counts.newCustomers = newCustomers.length;

  // adoption of older orders without an invoice
  const monthStart = instantFromKarachi(`${month}-01`, 0);
  const lo = new Date(monthStart.getTime() - 3 * 86_400_000);
  const hi = new Date(monthStart.getTime() + 34 * 86_400_000);
  const existingPhones = [...new Set(fresh.map((k) => k.phone).filter((p) => customerIdsByPhone.has(p)))];
  const legacyRows: LegacyOrder[] = [];
  for (const part of chunksOf(existingPhones, 3000)) {
    const rows = await db.order.findMany({
      where: { invoiceNo: null, supersededById: null, voidedAt: null, orderDate: { gte: lo, lt: hi }, customer: { phoneE164: { in: part } } },
      select: { id: true, orderDate: true, totalAmount: true, source: true, isSynthetic: true, customer: { select: { phoneE164: true } } },
    });
    for (const o of rows) legacyRows.push({ id: o.id, customerPhoneE164: o.customer.phoneE164, orderDate: o.orderDate, total: Number(o.totalAmount), source: o.source, isSynthetic: o.isSynthetic });
  }
  const incoming: IncomingSale[] = fresh.map((k) => ({ invoiceNo: k.invoiceNo, phoneE164: k.phone, orderDate: k.orderDate, total: k.total, isReplacement: k.isReplacement, existingOrderId: null }));
  const adoption = adoptLegacyOrders(legacyRows, incoming);
  const legacyById = new Map(legacyRows.map((l) => [l.id, l]));
  const freshByInvoice = new Map(fresh.map((k) => [k.invoiceNo, k]));
  const adoptedInvoices = new Set<string>();
  const adopt: MonthPlan["adopt"] = [];
  for (const a of adoption.adopt) {
    const k = freshByInvoice.get(a.invoiceNo)!;
    adoptedInvoices.add(a.invoiceNo);
    adopt.push({ legacyOrderId: a.legacyOrderId, invoiceNo: a.invoiceNo, statusRaw: k.statusRaw, state: k.state, channel: k.channel, sourceRaw: k.sourceRaw, productsText: k.productsText, itemsComplete: k.itemsComplete, courier: k.courier, payment: k.payment });
  }
  counts.adopted = adopt.length;
  const seedMatchedIds: string[] = [];
  const seedSeen = new Set<string>();
  const supersede: MonthPlan["supersede"] = [];
  for (const s of adoption.supersede) {
    const l = legacyById.get(s.legacyOrderId);
    if (l && legacyKind(l) === "CALL_CREATED") { if (!seedSeen.has(s.legacyOrderId)) { seedSeen.add(s.legacyOrderId); seedMatchedIds.push(s.legacyOrderId); } } // reported, never changed
    else supersede.push({ legacyOrderId: s.legacyOrderId, invoiceNo: s.invoiceNo });
  }
  counts.seedMatched = seedMatchedIds.length;
  counts.supersededImported = supersede.length;
  // the owner's tie-break rules for what the exact rule called ambiguous (src/lib/history/tie-break.ts)
  const tie = tieBreak(
    adoption.ambiguous.map((x) => legacyById.get(x.legacyOrderId)!).map((l) => ({ id: l.id, phone: l.customerPhoneE164, orderDate: l.orderDate, total: l.total, isCallCreated: legacyKind(l) === "CALL_CREATED" })),
    fresh.filter((k) => !k.isReplacement).map((k) => ({ invoiceNo: k.invoiceNo, phone: k.phone, orderDate: k.orderDate, total: k.total, cancelled: k.state === "CANCELLED" })),
    adoptedInvoices,
  );
  for (const p of tie.pairs) {
    const k = freshByInvoice.get(p.invoiceNo)!;
    adopt.push({ legacyOrderId: p.legacyOrderId, invoiceNo: p.invoiceNo, statusRaw: k.statusRaw, state: k.state, channel: k.channel, sourceRaw: k.sourceRaw, productsText: k.productsText, itemsComplete: k.itemsComplete, courier: k.courier, payment: k.payment });
  }
  counts.tieBreakAdopted = tie.pairs.length;
  counts.adopted = adopt.length;
  const ambiguousLegacyIds = tie.left;
  counts.ambiguousLegacy = ambiguousLegacyIds.length;

  const create: NewOrder[] = fresh.filter((k) => !adoptedInvoices.has(k.invoiceNo)).map((k) => ({ invoiceNo: k.invoiceNo, phone: k.phone, orderDate: k.orderDate, total: k.total, channel: k.channel, sourceRaw: k.sourceRaw, statusRaw: k.statusRaw, state: k.state, isReplacement: k.isReplacement, productsText: k.productsText, itemsComplete: k.itemsComplete, courier: k.courier, payment: k.payment }));
  counts.toCreate = create.length;
  counts.replacements = create.filter((c) => c.isReplacement).length;

  // drafts pause contact
  const today = ctx.exportedOn;
  const draftPauses = new Map<string, DateKey>();
  for (const d of drafts) {
    if (!d.ph) continue;
    const until = draftBlockUntil(new Date(d.at), today, settings.DRAFT_WINDOW_DAYS as number, settings.DRAFT_BLOCK_DAYS as number);
    if (until) draftPauses.set(d.ph, laterDay(draftPauses.get(d.ph) ?? null, until)!);
  }
  counts.draftPauses = draftPauses.size;

  const touched = new Set<string>(existingPhones);
  for (const k of create) touched.add(k.phone);
  counts.customersTouched = touched.size;

  const planHash = createHash("sha256")
    .update(JSON.stringify([ctx.fileSha256, month, create.map((c) => c.invoiceNo), adopt.map((a) => [a.legacyOrderId, a.invoiceNo]), updates.map((u) => u.id)]))
    .digest("hex");
  return { month, rowsRead, counts, heldStatusWords, create, updates, adopt, supersede, seedMatchedIds, ambiguousLegacyIds, newCustomers, customerIdsByPhone, draftPauses, planHash };
}

export type ApplyResult = { skipped: boolean; chunkId?: string; counts?: MonthPlan["counts"]; ms?: number };

export async function applyOrdersMonth(db: PrismaClient, ctx: OrdersMonthContext, month: string, plan: MonthPlan): Promise<ApplyResult> {
  const prior = await db.historyImportChunk.findUnique({ where: { fileSha256_chunkKey: { fileSha256: ctx.fileSha256, chunkKey: month } } });
  if (prior?.status === "APPLIED") return { skipped: true, chunkId: prior.id };
  const started = Date.now();
  const now = new Date();
  const exportEnd = endOfDay(ctx.exportedOn);
  const chunkId = prior?.id ?? newId();
  const settings = await getSettings(["FIRST_REORDER_DAYS"], db);

  try {
    await db.$transaction(
      async (tx) => {
        await tx.historyImportChunk.upsert({
          where: { fileSha256_chunkKey: { fileSha256: ctx.fileSha256, chunkKey: month } },
          create: { id: chunkId, kind: "ORDERS", filename: ctx.filename, fileSha256: ctx.fileSha256, chunkKey: month, status: "PREVIEWED", rowsRead: plan.rowsRead, summary: {}, planHash: plan.planHash, createdById: ctx.actorId },
          update: { status: "PREVIEWED", planHash: plan.planHash },
        });

        // 1. new customers
        const ids = new Map(plan.customerIdsByPhone);
        const created = plan.newCustomers.map((c) => {
          const id = newId();
          ids.set(c.phoneE164, id);
          return { id, name: c.name, phone: localFromE164(c.phoneE164)!, phoneE164: c.phoneE164, city: c.city, address: c.address };
        });
        await bulkInsertCustomers(tx, created, now);

        // 2. new orders
        for (const batch of chunksOf(plan.create, 1500)) {
          const f = <T>(pick: (o: NewOrder) => T) => batch.map(pick);
          await tx.$executeRaw`
            INSERT INTO "Order" (id, "invoiceNo", "customerId", source, "orderDate", "totalAmount", "deliveryStatus", channel, "orderSourceRaw", "statusRaw", state,
              "productsText", courier, "paymentMethod", "itemsComplete", "isReplacement", "firstSeenAt", "lastSeenAt", "historyChunkId")
            SELECT v.id, v.invoice_no, v.customer_id, 'ETAPS'::"DataSource", (v.order_date::timestamptz AT TIME ZONE 'UTC'), v.total, v.delivery_status, v.channel::"OrderChannel",
              v.source_raw, v.status_raw, v.state::"OrderState", v.products_text, v.courier, v.payment, v.items_complete, v.is_replacement,
              (${exportEnd.toISOString()}::timestamptz AT TIME ZONE 'UTC'), (${exportEnd.toISOString()}::timestamptz AT TIME ZONE 'UTC'), ${chunkId}
            FROM (SELECT unnest(${batch.map(() => newId())}::text[]) AS id,
                         unnest(${f((o) => o.invoiceNo)}::text[]) AS invoice_no,
                         unnest(${f((o) => ids.get(o.phone)!)}::text[]) AS customer_id,
                         unnest(${f((o) => o.orderDate.toISOString())}::text[]) AS order_date,
                         unnest(${f((o) => o.total)}::numeric[]) AS total,
                         unnest(${f((o) => deliveryStatusText(o.state))}::text[]) AS delivery_status,
                         unnest(${f((o) => o.channel)}::text[]) AS channel,
                         unnest(${f((o) => o.sourceRaw)}::text[]) AS source_raw,
                         unnest(${f((o) => o.statusRaw)}::text[]) AS status_raw,
                         unnest(${f((o) => o.state)}::text[]) AS state,
                         unnest(${f((o) => o.productsText)}::text[]) AS products_text,
                         unnest(${f((o) => o.courier)}::text[]) AS courier,
                         unnest(${f((o) => o.payment)}::text[]) AS payment,
                         unnest(${f((o) => o.itemsComplete)}::boolean[]) AS items_complete,
                         unnest(${f((o) => o.isReplacement)}::boolean[]) AS is_replacement) AS v`;
        }

        // 3. status changes of orders already stored (this export is newer)
        for (const batch of chunksOf(plan.updates, 1500)) {
          await tx.$executeRaw`
            UPDATE "Order" AS o SET "statusRaw" = v.status_raw, state = v.state::"OrderState", "deliveryStatus" = v.delivery_status,
              "lastSeenAt" = (${exportEnd.toISOString()}::timestamptz AT TIME ZONE 'UTC')
            FROM (SELECT unnest(${batch.map((u) => u.id)}::text[]) AS id, unnest(${batch.map((u) => u.statusRaw)}::text[]) AS status_raw,
                         unnest(${batch.map((u) => u.state)}::text[]) AS state, unnest(${batch.map((u) => deliveryStatusText(u.state))}::text[]) AS delivery_status) AS v
            WHERE o.id = v.id`;
        }

        // 4. older orders take their invoice number (nothing else about them is overwritten with a blank)
        for (const batch of chunksOf(plan.adopt, 1500)) {
          await tx.$executeRaw`
            UPDATE "Order" AS o SET "invoiceNo" = v.invoice_no, channel = v.channel::"OrderChannel", "orderSourceRaw" = v.source_raw, "statusRaw" = v.status_raw,
              state = v.state::"OrderState", "deliveryStatus" = v.delivery_status, "productsText" = COALESCE(v.products_text, o."productsText"), "itemsComplete" = v.items_complete,
              courier = COALESCE(v.courier, o.courier), "paymentMethod" = COALESCE(v.payment, o."paymentMethod"),
              "firstSeenAt" = COALESCE(o."firstSeenAt", (${exportEnd.toISOString()}::timestamptz AT TIME ZONE 'UTC')),
              "lastSeenAt" = (${exportEnd.toISOString()}::timestamptz AT TIME ZONE 'UTC')
            FROM (SELECT unnest(${batch.map((a) => a.legacyOrderId)}::text[]) AS id, unnest(${batch.map((a) => a.invoiceNo)}::text[]) AS invoice_no,
                         unnest(${batch.map((a) => a.channel)}::text[]) AS channel, unnest(${batch.map((a) => a.sourceRaw)}::text[]) AS source_raw,
                         unnest(${batch.map((a) => a.statusRaw)}::text[]) AS status_raw, unnest(${batch.map((a) => a.state)}::text[]) AS state,
                         unnest(${batch.map((a) => deliveryStatusText(a.state))}::text[]) AS delivery_status, unnest(${batch.map((a) => a.productsText)}::text[]) AS products_text,
                         unnest(${batch.map((a) => a.courier)}::text[]) AS courier, unnest(${batch.map((a) => a.payment)}::text[]) AS payment,
                         unnest(${batch.map((a) => a.itemsComplete)}::boolean[]) AS items_complete) AS v
            WHERE o.id = v.id AND o."invoiceNo" IS NULL`;
        }

        // 5. an older (imported) order replaced by an etaps order that was already stored: marked, never deleted
        for (const s of plan.supersede) {
          const by = await tx.order.findUnique({ where: { invoiceNo: s.invoiceNo }, select: { id: true } });
          if (by) await tx.order.update({ where: { id: s.legacyOrderId }, data: { supersededById: by.id } });
        }

        // 6. recent drafts pause contact (a later existing pause is kept)
        const pauseEntries = [...plan.draftPauses].filter(([p]) => ids.has(p));
        for (const batch of chunksOf(pauseEntries, 2000)) {
          await tx.$executeRaw`
            UPDATE "Customer" AS c SET
              "pauseReasonKey" = CASE WHEN c."callPausedUntil" IS NULL OR c."callPausedUntil" < v.until THEN 'RECENT_DRAFT' ELSE c."pauseReasonKey" END,
              "callPausedUntil" = GREATEST(c."callPausedUntil", v.until), "whatsappPausedUntil" = GREATEST(c."whatsappPausedUntil", v.until)
            FROM (SELECT unnest(${batch.map(([p]) => ids.get(p)!)}::text[]) AS id, unnest(${batch.map(([, d]) => d)}::date[]) AS until) AS v
            WHERE c.id = v.id`;
        }

        // 7. totals of every touched customer, then the next contact date of customers made by etaps data
        const touched = new Set<string>();
        for (const k of plan.create) touched.add(ids.get(k.phone)!);
        const changedOrderIds = [...plan.adopt.map((a) => a.legacyOrderId), ...plan.updates.map((u) => u.id)];
        for (const part of chunksOf(changedOrderIds, 3000)) for (const o of await tx.order.findMany({ where: { id: { in: part } }, select: { customerId: true } })) touched.add(o.customerId);
        const touchedIds = [...touched];
        await recomputeLedgerTotals(tx, touchedIds);
        for (const part of chunksOf(touchedIds, 3000)) {
          await tx.$executeRaw`
            UPDATE "Customer" AS c SET "nextContactDate" = COALESCE(c."expectedReorderDate", ld.d + (${settings.FIRST_REORDER_DAYS as number} * interval '1 day'))
            FROM (SELECT "customerId", max("orderDate") AS d FROM "Order"
                  WHERE state = 'DELIVERED' AND NOT "isReplacement" AND NOT "isTest" AND NOT "isSynthetic" AND "voidedAt" IS NULL AND "supersededById" IS NULL
                    AND "customerId" = ANY(${part}) GROUP BY "customerId") AS ld
            WHERE c.id = ld."customerId" AND c.source = 'ETAPS'`;
        }

        const summary = { counts: plan.counts, heldStatusWords: plan.heldStatusWords, exportedOn: ctx.exportedOn, adoptedOrderIds: plan.adopt.map((a) => a.legacyOrderId), seedMatchedIds: plan.seedMatchedIds, ambiguousLegacyIds: plan.ambiguousLegacyIds };
        await tx.historyImportChunk.update({ where: { id: chunkId }, data: { status: "APPLIED", appliedAt: new Date(), summary: JSON.parse(JSON.stringify(summary)) } });
        await writeAudit(tx, {
          actorId: ctx.actorId, action: "HISTORY_ORDERS_APPLIED", targetType: "HistoryImportChunk", targetId: chunkId,
          metadata: { month, filename: ctx.filename, ...plan.counts },
        });
      },
      { timeout: 900_000, maxWait: 30_000 }
    );
  } catch (e) {
    await db.historyImportChunk.upsert({
      where: { fileSha256_chunkKey: { fileSha256: ctx.fileSha256, chunkKey: month } },
      create: { id: chunkId, kind: "ORDERS", filename: ctx.filename, fileSha256: ctx.fileSha256, chunkKey: month, status: "FAILED", rowsRead: plan.rowsRead, summary: { error: String((e as Error).message).slice(0, 300) } },
      update: { status: "FAILED", summary: { error: String((e as Error).message).slice(0, 300) } },
    }).catch(() => undefined);
    throw e;
  }
  return { skipped: false, chunkId, counts: plan.counts, ms: Date.now() - started };
}

