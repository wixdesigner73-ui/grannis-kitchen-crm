// Re-checks rows that were held at upload time (unknown source, invalid phone) after the manager has said who a
// "Created By" name is, or has corrected a phone number. Rows that are now clear become orders, exactly as an
// upload would have made them; the rest stay held. One transaction, audit-logged by the caller. Nothing is
// deleted, and an invoice that already exists as an order is never created twice.

import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { buildOrder, type BuildContext, type OrderRecord } from "@/lib/etaps/build-order";
import { bulkInsertCustomers, bulkInsertOrders, newId } from "@/lib/etaps/apply-upload";
import { chunksOf, recomputeLedgerTotals } from "@/lib/etaps/customer-totals";
import type { EtapsRow } from "@/lib/etaps/validate-rows";
import { normaliseUsername, type EtapsRole } from "@/lib/ledger/classify-order";
import type { OrderState } from "@/lib/ledger/order-state";
import { localFromE164, normalizePhone } from "@/lib/phone";
import { getSettings } from "@/lib/settings/store";

export const RESOLVE_TRANSACTION_TIMEOUT_MS = 120_000;

export type ResolveSummary = {
  considered: number;
  created: number;
  stillHeld: number;
  alreadyInCrm: number;
  customersRecalculated: number;
};

const DATE_FIELDS = ["orderDate", "shippedAt", "deliveredAt", "statusAt"] as const;

// The stored payload is the parsed row as JSON: its dates are text again. null when the payload is not a row.
export function reviveRow(payload: unknown): EtapsRow | null {
  if (!payload || typeof payload !== "object") return null;
  const row = { ...(payload as Record<string, unknown>) } as Record<string, unknown>;
  for (const field of DATE_FIELDS) {
    const value = row[field];
    if (value === null || value === undefined) {
      row[field] = null;
      continue;
    }
    const d = new Date(String(value));
    if (Number.isNaN(d.getTime())) return null;
    row[field] = d;
  }
  if (!(row.orderDate instanceof Date) || typeof row.invoiceNo !== "string" || typeof row.total !== "number") return null;
  return row as unknown as EtapsRow;
}

export type ResolveOptions = {
  where: Prisma.HeldOrderRowWhereInput; // which unresolved rows to look at
  phoneOverride?: string; // a corrected phone, for ONE row (the invalid-phone screen)
  now: Date;
};

export async function resolveHeldRows(db: PrismaClient, options: ResolveOptions): Promise<ResolveSummary> {
  const summary: ResolveSummary = { considered: 0, created: 0, stillHeld: 0, alreadyInCrm: 0, customersRecalculated: 0 };

  return db.$transaction(
    async (tx) => {
      const held = await tx.heldOrderRow.findMany({ where: { AND: [{ resolvedAt: null }, options.where] }, orderBy: { createdAt: "asc" }, take: 5000 });
      summary.considered = held.length;
      if (held.length === 0) return summary;

      const [statusRows, userRows, testRows, settings] = await Promise.all([
        tx.orderStatusMap.findMany(),
        tx.etapsUser.findMany(),
        tx.testPhone.findMany(),
        getSettings(["REPLACEMENT_LIMIT", "WEBSITE_INVOICE_PATTERN"], tx),
      ]);
      const statusMap: Record<string, OrderState> = {};
      for (const r of statusRows) statusMap[r.rawValue] = r.state;
      const usernames = new Map<string, EtapsRole | null>();
      for (const u of userRows) usernames.set(normaliseUsername(u.username), u.etapsRole);
      const ctx: BuildContext = {
        statusMap, usernames, testPhones: new Set(testRows.map((t) => t.phoneE164)),
        websiteInvoicePattern: settings.WEBSITE_INVOICE_PATTERN as string, replacementLimit: settings.REPLACEMENT_LIMIT as number,
      };

      // rebuild each held row; only those that are now a clear ORDER move on
      const ready: { heldId: string; uploadId: string; record: OrderRecord }[] = [];
      for (const h of held) {
        const row = reviveRow(h.payload);
        if (!row) {
          summary.stillHeld++;
          continue;
        }
        if (options.phoneOverride !== undefined) {
          const phone = normalizePhone(options.phoneOverride);
          if (phone.status !== "VALID") {
            summary.stillHeld++;
            continue;
          }
          row.phoneRaw = options.phoneOverride;
          row.phoneE164 = phone.e164;
          row.phoneIssue = null;
        }
        const built = buildOrder(row, ctx);
        if (built.kind === "ORDER") ready.push({ heldId: h.id, uploadId: h.uploadId, record: built.record });
        else summary.stillHeld++;
      }
      if (ready.length === 0) return summary;

      // an invoice that is already an order is not created again
      const already = new Set<string>();
      for (const group of chunksOf(ready.map((r) => r.record.invoiceNo), 1000)) {
        for (const o of await tx.order.findMany({ where: { invoiceNo: { in: group } }, select: { invoiceNo: true } })) already.add(o.invoiceNo!);
      }
      const resolvedIds: string[] = [];
      const toCreate = ready.filter((r) => {
        if (already.has(r.record.invoiceNo)) {
          summary.alreadyInCrm++;
          resolvedIds.push(r.heldId);
          return false;
        }
        return true;
      });

      // customers: existing by phone; new ones unless their local number belongs to someone else
      const phones = [...new Set(toCreate.map((r) => r.record.phoneE164))];
      const customerIds = new Map<string, string>();
      for (const group of chunksOf(phones, 1000)) {
        for (const c of await tx.customer.findMany({ where: { phoneE164: { in: group } }, select: { id: true, phoneE164: true } })) customerIds.set(c.phoneE164!, c.id);
      }
      const newPhones = phones.filter((p) => !customerIds.has(p));
      const clashing = new Set<string>();
      for (const group of chunksOf(newPhones, 1000)) {
        const locals = group.map((p) => localFromE164(p)).filter((l): l is string => !!l);
        const taken = new Set((await tx.customer.findMany({ where: { phone: { in: locals } }, select: { phone: true } })).map((c) => c.phone));
        for (const p of group) if (taken.has(localFromE164(p) ?? "")) clashing.add(p);
      }
      const createNow = toCreate.filter((r) => {
        if (clashing.has(r.record.phoneE164)) {
          summary.stillHeld++;
          return false;
        }
        return true;
      });

      const firstRecord = new Map<string, (typeof createNow)[number]["record"]>();
      for (const r of createNow) if (!firstRecord.has(r.record.phoneE164)) firstRecord.set(r.record.phoneE164, r.record);
      const newCustomers = newPhones
        .filter((p) => firstRecord.has(p))
        .map((phone) => {
          const r = firstRecord.get(phone)!;
          const id = newId();
          customerIds.set(phone, id);
          return { id, name: r.customerName ?? `Customer ${phone.slice(-4)}`, phone: localFromE164(phone)!, phoneE164: phone, city: r.city, address: r.address };
        });
      await bulkInsertCustomers(tx, newCustomers, options.now);

      // orders, grouped by the upload the row came from (so each keeps its upload as "last seen in")
      const byUpload = new Map<string, typeof createNow>();
      for (const r of createNow) byUpload.set(r.uploadId, [...(byUpload.get(r.uploadId) ?? []), r]);
      for (const [uploadId, rows] of byUpload) {
        await bulkInsertOrders(tx, rows.map((r) => ({ r: r.record, customerId: customerIds.get(r.record.phoneE164)! })), uploadId, options.now);
      }
      summary.created = createNow.length;
      resolvedIds.push(...createNow.map((r) => r.heldId));

      for (const group of chunksOf(resolvedIds, 1000)) {
        await tx.heldOrderRow.updateMany({ where: { id: { in: group } }, data: { resolvedAt: options.now } });
      }
      summary.customersRecalculated = await recomputeLedgerTotals(tx, createNow.map((r) => customerIds.get(r.record.phoneE164)!));
      return summary;
    },
    { timeout: RESOLVE_TRANSACTION_TIMEOUT_MS, maxWait: 20_000 }
  );
}
