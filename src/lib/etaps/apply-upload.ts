// "Save" step of an etaps upload. Runs the check again, refuses if the plan is not exactly the one the
// manager previewed (planHash), then writes EVERYTHING in one transaction: if any step fails, nothing is
// saved. Inserts and updates are done in batches (one statement per 500 rows), and the transaction has an
// explicit timeout, so a big upload neither needs thousands of round trips nor can hang forever.
// Other work is not blocked: the transaction only locks the rows it writes.

import { randomUUID } from "node:crypto";
import { Prisma, type PrismaClient } from "@/generated/prisma/client";
import { writeAudit } from "@/lib/audit";
import { chunksOf, recomputeLedgerTotals } from "@/lib/etaps/customer-totals";
import { prepareUpload, type PreparedReady, type UploadInput } from "@/lib/etaps/prepare-upload";
import { clearOldStoredFiles } from "@/lib/etaps/retention";
import type { OrderRecord } from "@/lib/etaps/build-order";
import type { OrderState } from "@/lib/ledger/order-state";
import { localFromE164 } from "@/lib/phone";
import { getSetting } from "@/lib/settings/store";
import { addCalendarDays, startOfKarachiDay } from "@/lib/time";

export const APPLY_TRANSACTION_TIMEOUT_MS = 180_000;
export const APPLY_TRANSACTION_MAX_WAIT_MS = 20_000;
const BATCH = 500;

export type ApplyInput = UploadInput & { planHash: string; actorId: string; ip?: string | null };

export type ApplyOutcome =
  | { status: "APPLIED"; uploadId: string; summary: PreparedReady["summary"]; retentionCleared: number }
  | { status: "ALREADY_LOADED"; uploadId: string }
  | { status: "PLAN_CHANGED" }
  | { status: "REFUSED"; reason: "NOT_READY" | "CREATED_BY_CONFIRMATION_REQUIRED" | "FORCE_REQUIRED"; issues: unknown[] };

export type ApplyHooks = { afterStep?: (step: string) => void | Promise<void> }; // used by tests to prove the rollback

// What the old screens show in the free-text delivery column for an etaps order.
export const deliveryStatusText = (state: OrderState): string => (state === "UNMAPPED" ? "UNKNOWN" : state);

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

type Tx = Prisma.TransactionClient;

export const newId = () => "c" + randomUUID().replace(/-/g, "");
const INSERT_BATCH = 1000;

// Inserts are one statement per 1,000 rows (unnest of parallel arrays). Measured on 20,000 orders, Prisma's
// createMany took 23 s and a lot of memory; this takes a fraction of both.
export async function bulkInsertCustomers(tx: Tx, customers: { id: string; name: string; phone: string; phoneE164: string; city: string | null; address: string | null }[], now: Date) {
  const nowText = now.toISOString();
  for (const batch of chunksOf(customers, INSERT_BATCH)) {
    await tx.$executeRaw`
      INSERT INTO "Customer" (id, name, phone, "phoneE164", city, address, source, "updatedAt")
      SELECT v.id, v.name, v.phone, v.e164, v.city, v.address, 'ETAPS'::"DataSource", (${nowText}::timestamptz AT TIME ZONE 'UTC')
      FROM (
        SELECT unnest(${batch.map((c) => c.id)}::text[]) AS id,
               unnest(${batch.map((c) => c.name)}::text[]) AS name,
               unnest(${batch.map((c) => c.phone)}::text[]) AS phone,
               unnest(${batch.map((c) => c.phoneE164)}::text[]) AS e164,
               unnest(${batch.map((c) => c.city)}::text[]) AS city,
               unnest(${batch.map((c) => c.address)}::text[]) AS address
      ) AS v`;
  }
}

export async function bulkInsertOrders(tx: Tx, rows: { r: OrderRecord; customerId: string }[], uploadId: string, now: Date) {
  const nowText = now.toISOString();
  for (const batch of chunksOf(rows, INSERT_BATCH)) {
    const f = <T>(pick: (r: OrderRecord) => T) => batch.map((b) => pick(b.r));
    const d = (pick: (r: OrderRecord) => Date | null) => batch.map((b) => iso(pick(b.r)));
    await tx.$executeRaw`
      INSERT INTO "Order" (id, "invoiceNo", "customerId", source, "orderDate", "totalAmount", "deliveryStatus", channel, "createdByUsername", "orderSourceRaw",
        "statusRaw", state, "statusUpdatedAt", "shippedAt", "deliveredAt", "cancelReason", "deliveryCharges", "paymentMethod", courier, "productsText",
        "itemsComplete", "isReplacement", "firstSeenAt", "lastSeenAt", "lastUploadId")
      SELECT v.id, v.invoice_no, v.customer_id, 'ETAPS'::"DataSource", (v.order_date::timestamptz AT TIME ZONE 'UTC'), v.total, v.delivery_status,
        v.channel::"OrderChannel", v.created_by, v.source_raw, v.status_raw, v.state::"OrderState", (v.status_at::timestamptz AT TIME ZONE 'UTC'),
        (v.shipped_at::timestamptz AT TIME ZONE 'UTC'), (v.delivered_at::timestamptz AT TIME ZONE 'UTC'), v.cancel_reason, v.delivery_charges,
        v.payment_method, v.courier, v.products_text, v.items_complete, v.is_replacement,
        (${nowText}::timestamptz AT TIME ZONE 'UTC'), (${nowText}::timestamptz AT TIME ZONE 'UTC'), ${uploadId}
      FROM (
        SELECT unnest(${batch.map(() => newId())}::text[]) AS id,
               unnest(${f((r) => r.invoiceNo)}::text[]) AS invoice_no,
               unnest(${batch.map((b) => b.customerId)}::text[]) AS customer_id,
               unnest(${d((r) => r.orderDate)}::text[]) AS order_date,
               unnest(${f((r) => r.total)}::numeric[]) AS total,
               unnest(${f((r) => deliveryStatusText(r.state))}::text[]) AS delivery_status,
               unnest(${f((r) => r.channel)}::text[]) AS channel,
               unnest(${f((r) => r.createdByUsername)}::text[]) AS created_by,
               unnest(${f((r) => r.orderSourceRaw)}::text[]) AS source_raw,
               unnest(${f((r) => r.statusRaw)}::text[]) AS status_raw,
               unnest(${f((r) => r.state)}::text[]) AS state,
               unnest(${d((r) => r.statusUpdatedAt)}::text[]) AS status_at,
               unnest(${d((r) => r.shippedAt)}::text[]) AS shipped_at,
               unnest(${d((r) => r.deliveredAt)}::text[]) AS delivered_at,
               unnest(${f((r) => r.cancelReason)}::text[]) AS cancel_reason,
               unnest(${f((r) => r.deliveryCharges)}::numeric[]) AS delivery_charges,
               unnest(${f((r) => r.paymentMethod)}::text[]) AS payment_method,
               unnest(${f((r) => r.courier)}::text[]) AS courier,
               unnest(${f((r) => r.productsText)}::text[]) AS products_text,
               unnest(${f((r) => r.itemsComplete)}::boolean[]) AS items_complete,
               unnest(${f((r) => r.isReplacement)}::boolean[]) AS is_replacement
      ) AS v`;
  }
}

// One UPDATE per batch. A NULL in an array means "leave this column as it is" (COALESCE), which is exactly the
// rule of planUpsert: a blank never overwrites a stored value.
async function bulkUpdateOrders(tx: Tx, rows: { id: string; set: Record<string, unknown> }[], uploadId: string, now: Date) {
  for (const batch of chunksOf(rows, BATCH)) {
    const col = (name: string) => batch.map((r) => r.set[name] ?? null);
    const when = (name: string) => batch.map((r) => iso(r.set[name] as Date | null | undefined));
    const ids = batch.map((r) => r.id);
    const nowText = now.toISOString();
    await tx.$executeRaw`
      UPDATE "Order" AS o SET
        "invoiceNo" = COALESCE(v.invoice_no, o."invoiceNo"),
        "orderDate" = COALESCE((v.order_date::timestamptz AT TIME ZONE 'UTC'), o."orderDate"),
        "totalAmount" = COALESCE(v.total_amount, o."totalAmount"),
        "channel" = COALESCE(v.channel::"OrderChannel", o."channel"),
        "createdByUsername" = COALESCE(v.created_by, o."createdByUsername"),
        "orderSourceRaw" = COALESCE(v.source_raw, o."orderSourceRaw"),
        "statusRaw" = COALESCE(v.status_raw, o."statusRaw"),
        "state" = COALESCE(v.state::"OrderState", o."state"),
        "statusUpdatedAt" = COALESCE((v.status_at::timestamptz AT TIME ZONE 'UTC'), o."statusUpdatedAt"),
        "shippedAt" = COALESCE((v.shipped_at::timestamptz AT TIME ZONE 'UTC'), o."shippedAt"),
        "deliveredAt" = COALESCE((v.delivered_at::timestamptz AT TIME ZONE 'UTC'), o."deliveredAt"),
        "cancelReason" = COALESCE(v.cancel_reason, o."cancelReason"),
        "deliveryCharges" = COALESCE(v.delivery_charges, o."deliveryCharges"),
        "paymentMethod" = COALESCE(v.payment_method, o."paymentMethod"),
        "courier" = COALESCE(v.courier, o."courier"),
        "productsText" = COALESCE(v.products_text, o."productsText"),
        "itemsComplete" = COALESCE(v.items_complete, o."itemsComplete"),
        "isReplacement" = COALESCE(v.is_replacement, o."isReplacement"),
        "deliveryStatus" = COALESCE(v.delivery_status, o."deliveryStatus"),
        "lastUploadId" = ${uploadId},
        "lastSeenAt" = (${nowText}::timestamptz AT TIME ZONE 'UTC'),
        "firstSeenAt" = COALESCE(o."firstSeenAt", (${nowText}::timestamptz AT TIME ZONE 'UTC'))
      FROM (
        SELECT unnest(${ids}::text[]) AS id,
               unnest(${col("invoiceNo")}::text[]) AS invoice_no,
               unnest(${when("orderDate")}::text[]) AS order_date,
               unnest(${col("totalAmount")}::numeric[]) AS total_amount,
               unnest(${col("channel")}::text[]) AS channel,
               unnest(${col("createdByUsername")}::text[]) AS created_by,
               unnest(${col("orderSourceRaw")}::text[]) AS source_raw,
               unnest(${col("statusRaw")}::text[]) AS status_raw,
               unnest(${col("state")}::text[]) AS state,
               unnest(${when("statusUpdatedAt")}::text[]) AS status_at,
               unnest(${when("shippedAt")}::text[]) AS shipped_at,
               unnest(${when("deliveredAt")}::text[]) AS delivered_at,
               unnest(${col("cancelReason")}::text[]) AS cancel_reason,
               unnest(${col("deliveryCharges")}::numeric[]) AS delivery_charges,
               unnest(${col("paymentMethod")}::text[]) AS payment_method,
               unnest(${col("courier")}::text[]) AS courier,
               unnest(${col("productsText")}::text[]) AS products_text,
               unnest(${col("itemsComplete")}::boolean[]) AS items_complete,
               unnest(${col("isReplacement")}::boolean[]) AS is_replacement,
               unnest(${col("deliveryStatus")}::text[]) AS delivery_status
      ) AS v
      WHERE o.id = v.id`;
  }
}

export async function applyUpload(db: PrismaClient, input: ApplyInput, hooks: ApplyHooks = {}): Promise<ApplyOutcome> {
  const now = input.uploadedAt;
  const prepared = await prepareUpload(db, input);
  if (prepared.status === "ALREADY_LOADED") return { status: "ALREADY_LOADED", uploadId: prepared.uploadId };
  if (prepared.status !== "READY") return { status: "REFUSED", reason: prepared.requires.forceWindow ? "FORCE_REQUIRED" : "NOT_READY", issues: prepared.issues };
  if (prepared.requires.createdByConfirmation && !input.createdByConfirmed) {
    return { status: "REFUSED", reason: "CREATED_BY_CONFIRMATION_REQUIRED", issues: prepared.issues };
  }
  if (prepared.planHash !== input.planHash) return { status: "PLAN_CHANGED" };

  const retentionDays = await getSetting("UPLOAD_RAW_RETENTION_DAYS", db);

  try {
    const outcome = await db.$transaction(
      async (tx) => {
        const step = async (name: string) => {
          await hooks.afterStep?.(name);
        };
        const { plan, summary, parse } = prepared;
        const warnings = prepared.issues.filter((i) => i.severity === "WARNING");

        // 1. the upload row (the unique kind+sha256 makes a second identical upload fail here, changing nothing)
        const window = parse.expectedWindow
          ? { from: parse.expectedWindow.from, to: parse.expectedWindow.toExclusive }
          : { from: startOfKarachiDay(parse.expectedDay!), to: startOfKarachiDay(addCalendarDays(parse.expectedDay!, 1)) };
        const upload = await tx.reportUpload.create({
          data: {
            kind: prepared.kind,
            status: warnings.length > 0 || prepared.forced ? "ACCEPTED_WITH_WARNINGS" : "ACCEPTED",
            filename: prepared.filename.slice(0, 200),
            sha256: prepared.sha256,
            expectedFrom: window.from,
            expectedTo: window.to,
            actualFrom: parse.window?.actualFrom ?? null,
            actualTo: parse.window?.actualTo ?? null,
            rowCount: parse.stats.rowsRead,
            createdCount: summary.created,
            updatedCount: summary.updated,
            unchangedCount: summary.unchanged,
            rejectedRows: parse.stats.rowsRejected,
            testRows: summary.testRows,
            heldRows: summary.heldInvalidPhone + summary.heldUnknownSource + summary.heldPhoneClash,
            warnings: JSON.parse(JSON.stringify(warnings.map((w) => ({ code: w.code, message: w.message, rowNumber: w.rowNumber ?? null })))),
            mappingVersion: "default-1",
            forcedById: prepared.forced ? input.actorId : null,
            forcedNote: prepared.forced ? prepared.forced.reason : null,
            uploadedById: input.actorId,
            uploadedAt: now,
            raw: Buffer.from(input.bytes),
            chosenDay: prepared.chosenDay,
            createdByConfirmedById: prepared.requires.createdByConfirmation ? input.actorId : null,
            createdByConfirmedAt: prepared.requires.createdByConfirmation ? now : null,
            summary: JSON.parse(
              JSON.stringify({
                ...summary,
                impact: prepared.impact,
                adoption: { adopt: prepared.adoption.adopt.length, supersede: prepared.adoption.supersede.length, ambiguous: prepared.adoption.ambiguous.slice(0, 200), unmatched: prepared.adoption.unmatched.slice(0, 200) },
                conflicts: plan.conflicts,
                staleStatus: plan.staleStatus.slice(0, 200),
              })
            ),
          },
        });
        await step("upload-row");

        // 2. new customers
        const customerIds = new Map(prepared.customerIdsByPhone);
        const firstRecord = new Map<string, OrderRecord>();
        for (const r of plan.create) if (!firstRecord.has(r.phoneE164)) firstRecord.set(r.phoneE164, r);
        const newCustomers = prepared.newCustomerPhones.map((phone) => {
          const r = firstRecord.get(phone)!;
          const id = newId();
          customerIds.set(phone, id);
          return { id, name: r.customerName ?? `Customer ${phone.slice(-4)}`, phone: localFromE164(phone)!, phoneE164: phone, city: r.city, address: r.address };
        });
        await bulkInsertCustomers(tx, newCustomers, now);
        await step("customers");

        // 3. new orders
        await bulkInsertOrders(tx, plan.create.map((r) => ({ r, customerId: customerIds.get(r.phoneE164)! })), upload.id, now);
        await step("orders-created");

        // 4. changed orders (including legacy orders that take their invoice number)
        const updates = plan.update.map((u) => {
          const set: Record<string, unknown> = { invoiceNo: u.invoiceNo };
          // (the plan names the total "total"; the column is totalAmount)
          for (const [field, change] of Object.entries(u.changes)) set[field === "total" ? "totalAmount" : field] = change.to;
          if (u.changes.state) set.deliveryStatus = deliveryStatusText(u.changes.state.to as OrderState);
          return { id: u.orderId, set };
        });
        await bulkUpdateOrders(tx, updates, upload.id, now);
        for (const invoices of chunksOf(plan.unchanged, 1000)) {
          await tx.order.updateMany({ where: { invoiceNo: { in: invoices } }, data: { lastSeenAt: now } });
        }
        await step("orders-updated");

        // 5. older orders replaced by an etaps order: marked, never deleted
        if (prepared.adoption.supersede.length > 0) {
          const createdIds = new Map<string, string>();
          for (const invoices of chunksOf(prepared.adoption.supersede.filter((s) => !s.byOrderId).map((s) => s.invoiceNo), 1000)) {
            for (const o of await tx.order.findMany({ where: { invoiceNo: { in: invoices } }, select: { id: true, invoiceNo: true } })) createdIds.set(o.invoiceNo!, o.id);
          }
          for (const s of prepared.adoption.supersede) {
            const by = s.byOrderId ?? createdIds.get(s.invoiceNo);
            if (by) await tx.order.update({ where: { id: s.legacyOrderId }, data: { supersededById: by } });
          }
        }
        await step("superseded");

        // 6. usernames, held rows, test rows
        const newUsers = new Map<string, string>();
        for (const b of prepared.built) if (b.kind !== "TEST" && b.newUsername) newUsers.set(b.newUsername.trim().replace(/\s+/g, " ").toLowerCase(), b.newUsername);
        if (newUsers.size > 0) {
          await tx.etapsUser.createMany({
            data: [...newUsers].map(([username, displayName]) => ({ username, displayName, etapsRole: null, firstSeenInUploadId: upload.id })),
            skipDuplicates: true,
          });
        }
        const held = prepared.built.flatMap((b) => (b.kind === "HELD" ? [b] : []));
        const stillHeld = new Set<string>();
        for (const invoices of chunksOf(held.map((h) => h.row.invoiceNo), 1000)) {
          for (const r of await tx.heldOrderRow.findMany({ where: { invoiceNo: { in: invoices }, resolvedAt: null }, select: { invoiceNo: true } })) stillHeld.add(r.invoiceNo!);
        }
        const heldData: Prisma.HeldOrderRowCreateManyInput[] = held
          .filter((h) => !stillHeld.has(h.row.invoiceNo))
          .map((h) => ({
            uploadId: upload.id, rowNumber: h.row.rowNumber, invoiceNo: h.row.invoiceNo, createdByUsername: h.row.createdBy, phoneRaw: h.row.phoneRaw,
            reason: `${h.code}: ${h.reason}`, payload: JSON.parse(JSON.stringify(h.row)),
          }));
        const testData: Prisma.HeldOrderRowCreateManyInput[] = prepared.built.flatMap((b) =>
          b.kind === "TEST"
            ? [{ uploadId: upload.id, rowNumber: b.rowNumber, invoiceNo: b.invoiceNo, phoneRaw: b.phoneRaw, reason: `TEST: ${b.reason}`, payload: { test: true }, resolvedAt: now }]
            : []
        );
        for (const batch of chunksOf([...heldData, ...testData], BATCH)) await tx.heldOrderRow.createMany({ data: batch });
        await step("held-rows");

        // 6b. recent draft orders (real export): the customer is not contacted until the day shown; a later pause is kept
        const pauses = prepared.draftPauses.filter(([phone]) => customerIds.has(phone));
        for (const batch of chunksOf(pauses, 2000)) {
          await tx.$executeRaw`
            UPDATE "Customer" AS c SET
              "pauseReasonKey" = CASE WHEN c."callPausedUntil" IS NULL OR c."callPausedUntil" < v.until THEN 'RECENT_DRAFT' ELSE c."pauseReasonKey" END,
              "callPausedUntil" = GREATEST(c."callPausedUntil", v.until), "whatsappPausedUntil" = GREATEST(c."whatsappPausedUntil", v.until)
            FROM (SELECT unnest(${batch.map(([p]) => customerIds.get(p)!)}::text[]) AS id, unnest(${batch.map(([, d]) => d)}::date[]) AS until) AS v
            WHERE c.id = v.id`;
        }
        await step("draft-pauses");

        // 7. cached totals of the customers whose orders changed
        const touched = new Set<string>();
        for (const r of plan.create) touched.add(customerIds.get(r.phoneE164)!);
        for (const u of plan.update) {
          const phone = prepared.existingByInvoice.get(u.invoiceNo)?.customerPhoneE164;
          if (phone && customerIds.has(phone)) touched.add(customerIds.get(phone)!);
        }
        for (const s of prepared.adoption.supersede) {
          const phone = prepared.legacyPhoneById.get(s.legacyOrderId);
          if (phone && customerIds.has(phone)) touched.add(customerIds.get(phone)!);
        }
        await recomputeLedgerTotals(tx, [...touched]);
        await step("totals");

        // 8. the audit trail
        await writeAudit(tx, {
          actorId: input.actorId, action: "UPLOAD_APPLIED", targetType: "ReportUpload", targetId: upload.id, ip: input.ip ?? null,
          metadata: {
            kind: prepared.kind, filename: prepared.filename, sha256: prepared.sha256, chosenDay: prepared.chosenDay,
            created: summary.created, updated: summary.updated, unchanged: summary.unchanged, held: upload.heldRows, test: summary.testRows,
            conflicts: summary.conflicts, totalChanges: summary.totalChanges.length, customersRecalculated: touched.size,
          },
        });
        if (prepared.forced) {
          await writeAudit(tx, {
            actorId: input.actorId, action: "UPLOAD_WINDOW_FORCED", targetType: "ReportUpload", targetId: upload.id, ip: input.ip ?? null,
            before: { expected: parse.expectedDay ?? parse.expectedWindow?.toKey ?? null, daysFound: parse.window?.daysFound ?? [] },
            after: { typedDay: prepared.forced.day, reason: prepared.forced.reason },
          });
        }
        if (prepared.requires.createdByConfirmation) {
          await writeAudit(tx, {
            actorId: input.actorId, action: "UPLOAD_CREATED_BY_CONFIRMED", targetType: "ReportUpload", targetId: upload.id, ip: input.ip ?? null,
            after: { message: "The file has no Created By column; the uploader confirmed that orders cannot be credited from it." },
          });
        }
        return { uploadId: upload.id, summary };
      },
      { timeout: APPLY_TRANSACTION_TIMEOUT_MS, maxWait: APPLY_TRANSACTION_MAX_WAIT_MS }
    );

    // housekeeping outside the transaction: a failure here must not undo a saved upload
    let retentionCleared = 0;
    try {
      retentionCleared = await clearOldStoredFiles(db, now, retentionDays);
      if (retentionCleared > 0) {
        await writeAudit(db, { actorId: input.actorId, action: "RAW_FILES_CLEARED", targetType: "ReportUpload", metadata: { count: retentionCleared, retentionDays } });
      }
    } catch (error) {
      console.warn("[etaps] clearing old stored files failed:", error instanceof Error ? error.message : "unknown error");
    }
    return { status: "APPLIED", uploadId: outcome.uploadId, summary: outcome.summary, retentionCleared };
  } catch (error) {
    // two identical uploads at the same moment: the second one loses on the unique index and changes nothing
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const again = await db.reportUpload.findUnique({ where: { kind_sha256: { kind: prepared.kind, sha256: prepared.sha256 } }, select: { id: true } });
      if (again) return { status: "ALREADY_LOADED", uploadId: again.id };
    }
    throw error;
  }
}
