// T-HISTORY: imports ONE month of staged calls into ImportedCall (kept apart from CallLog so dashboards, commission and the
// old assignment engine are untouched). Only calls to known customers are stored; the rest are counted. A call that
// already exists (same duplicate key) is skipped, so overlapping files and re-runs add nothing. One transaction per month.

import type { PrismaClient } from "@/generated/prisma/client";
import { writeAudit } from "@/lib/audit";
import { newId } from "@/lib/etaps/apply-upload";
import { chunksOf } from "@/lib/etaps/customer-totals";
import { readStaged, type StagedCall, type StageManifest } from "@/lib/history/stage";

export type CallsMonthContext = { stageDir: string; prefix: string; filename: string; fileSha256: string; actorId: string | null };

type Agents = NonNullable<StageManifest["agents"]>;

// Registers every cleaned agent name found in the files. New names start as PENDING; confirmed names keep their answer.
export async function upsertAliases(db: PrismaClient, agents: Agents): Promise<{ created: number; total: number }> {
  let created = 0;
  for (const [key, a] of Object.entries(agents)) {
    const existing = await db.callAgentAlias.findUnique({ where: { key } });
    const spellings = [...new Set([...((existing?.spellings as string[] | undefined) ?? []), ...a.spellings])].slice(0, 12);
    const first = new Date(a.first), last = new Date(a.last);
    if (!existing) {
      await db.callAgentAlias.create({ data: { key, label: a.spellings[0]?.trim() || key, spellings, callCount: a.count, firstCallAt: first, lastCallAt: last } });
      created++;
    } else {
      await db.callAgentAlias.update({
        where: { key },
        data: {
          spellings, callCount: Math.max(existing.callCount, a.count),
          firstCallAt: existing.firstCallAt && existing.firstCallAt < first ? existing.firstCallAt : first,
          lastCallAt: existing.lastCallAt && existing.lastCallAt > last ? existing.lastCallAt : last,
        },
      });
    }
  }
  return { created, total: Object.keys(agents).length };
}

export async function unconfirmedAliases(db: PrismaClient, keys: readonly string[]): Promise<string[]> {
  const rows = await db.callAgentAlias.findMany({ where: { key: { in: [...keys] }, kind: "PENDING" }, select: { key: true } });
  const found = new Set((await db.callAgentAlias.findMany({ where: { key: { in: [...keys] } }, select: { key: true } })).map((r) => r.key));
  return [...rows.map((r) => r.key), ...keys.filter((k) => !found.has(k))];
}

export type CallsMonthResult = { skipped: boolean; read: number; notACustomer: number; inserted: number; alreadyThere: number; ms: number };

export async function applyCallsMonth(db: PrismaClient, ctx: CallsMonthContext, month: string): Promise<CallsMonthResult> {
  const prior = await db.historyImportChunk.findUnique({ where: { fileSha256_chunkKey: { fileSha256: ctx.fileSha256, chunkKey: month } } });
  if (prior?.status === "APPLIED") return { skipped: true, read: 0, notACustomer: 0, inserted: 0, alreadyThere: 0, ms: 0 };
  const started = Date.now();
  const calls: StagedCall[] = [];
  for await (const c of readStaged<StagedCall>(ctx.stageDir, ctx.prefix, month)) calls.push(c);
  const chunkId = prior?.id ?? newId();

  try {
    return await db.$transaction(
      async (tx) => {
        await tx.historyImportChunk.upsert({
          where: { fileSha256_chunkKey: { fileSha256: ctx.fileSha256, chunkKey: month } },
          create: { id: chunkId, kind: "CALLS", filename: ctx.filename, fileSha256: ctx.fileSha256, chunkKey: month, status: "PREVIEWED", rowsRead: calls.length, summary: {}, createdById: ctx.actorId },
          update: { status: "PREVIEWED" },
        });
        const phones = [...new Set(calls.map((c) => c.ph))];
        const customerByPhone = new Map<string, string>();
        for (const part of chunksOf(phones, 3000)) {
          for (const c of await tx.customer.findMany({ where: { phoneE164: { in: part } }, select: { id: true, phoneE164: true } })) customerByPhone.set(c.phoneE164!, c.id);
        }
        const matched = calls.filter((c) => customerByPhone.has(c.ph));
        let inserted = 0;
        for (const batch of chunksOf(matched, 2000)) {
          const f = <T>(pick: (c: StagedCall) => T) => batch.map(pick);
          inserted += await tx.$executeRaw`
            INSERT INTO "ImportedCall" (id, "customerId", "phoneE164", "calledAt", direction, result, dropped, "durationSecs", "answeredSecs", "agentKey", "dedupeKey", "sourceFile", "externalId", "orderInvoice", "chunkId")
            SELECT v.id, v.customer_id, v.phone, (v.called_at::timestamptz AT TIME ZONE 'UTC'), v.direction::"CallDirection", v.result::"CallResult", v.dropped, v.duration, v.answered,
                   v.agent_key, v.dedupe_key, v.source_file, v.external_id, v.order_invoice, ${chunkId}
            FROM (SELECT unnest(${batch.map(() => newId())}::text[]) AS id,
                         unnest(${f((c) => customerByPhone.get(c.ph)!)}::text[]) AS customer_id,
                         unnest(${f((c) => c.ph)}::text[]) AS phone,
                         unnest(${f((c) => c.at)}::text[]) AS called_at,
                         unnest(${f((c) => c.dir)}::text[]) AS direction,
                         unnest(${f((c) => c.res)}::text[]) AS result,
                         unnest(${f((c) => c.dropped)}::boolean[]) AS dropped,
                         unnest(${f((c) => c.dur)}::int[]) AS duration,
                         unnest(${f((c) => c.ans)}::int[]) AS answered,
                         unnest(${f((c) => (c.ak === "" ? null : c.ak))}::text[]) AS agent_key,
                         unnest(${f((c) => c.dk)}::text[]) AS dedupe_key,
                         unnest(${f((c) => c.file)}::text[]) AS source_file,
                         unnest(${f((c) => c.ext)}::text[]) AS external_id,
                         unnest(${f((c) => c.inv)}::text[]) AS order_invoice) AS v
            ON CONFLICT ("dedupeKey") DO NOTHING`;
        }
        const result = { read: calls.length, notACustomer: calls.length - matched.length, inserted, alreadyThere: matched.length - inserted };
        await tx.historyImportChunk.update({ where: { id: chunkId }, data: { status: "APPLIED", appliedAt: new Date(), summary: result } });
        await writeAudit(tx, { actorId: ctx.actorId, action: "HISTORY_CALLS_APPLIED", targetType: "HistoryImportChunk", targetId: chunkId, metadata: { month, filename: ctx.filename, ...result } });
        return { skipped: false, ...result, ms: Date.now() - started };
      },
      { timeout: 600_000, maxWait: 30_000 }
    );
  } catch (e) {
    await db.historyImportChunk.upsert({
      where: { fileSha256_chunkKey: { fileSha256: ctx.fileSha256, chunkKey: month } },
      create: { id: chunkId, kind: "CALLS", filename: ctx.filename, fileSha256: ctx.fileSha256, chunkKey: month, status: "FAILED", rowsRead: calls.length, summary: { error: String((e as Error).message).slice(0, 300) } },
      update: { status: "FAILED", summary: { error: String((e as Error).message).slice(0, 300) } },
    }).catch(() => undefined);
    throw e;
  }
}

// A manual order (invoice YYYY/N) is credited to the agent of the call that carries its Order ID and happened at or before the
// order (the latest such call wins). Website orders are never credited. A name is credited only if its owner confirmed it as a
// current agent or a former agent. Orders with no such call stay uncredited. Returns how many were credited.
export async function creditManualOrders(db: PrismaClient): Promise<{ credited: number; linkedButUncredited: number }> {
  const credited = await db.$executeRaw`
    UPDATE "Order" AS o SET "creditedAgentKey" = pick."agentKey"
    FROM (SELECT DISTINCT ON (o2.id) o2.id, ic."agentKey"
          FROM "Order" o2
          JOIN "ImportedCall" ic ON ic."orderInvoice" = o2."invoiceNo" AND ic."customerId" = o2."customerId"
          JOIN "CallAgentAlias" a ON a.key = ic."agentKey" AND a.kind IN ('USER', 'FORMER')
          WHERE o2."invoiceNo" ~ '^[0-9]{4}/[0-9]+$' AND o2."creditedAgentKey" IS NULL AND ic."calledAt" <= o2."orderDate"
          ORDER BY o2.id, ic."calledAt" DESC) AS pick
    WHERE o.id = pick.id`;
  const linked = await db.$queryRaw<{ n: bigint }[]>`
    SELECT count(DISTINCT o.id) AS n FROM "Order" o JOIN "ImportedCall" ic ON ic."orderInvoice" = o."invoiceNo"
    WHERE o."invoiceNo" ~ '^[0-9]{4}/[0-9]+$' AND o."creditedAgentKey" IS NULL`;
  return { credited, linkedButUncredited: Number(linked[0]?.n ?? 0) };
}
