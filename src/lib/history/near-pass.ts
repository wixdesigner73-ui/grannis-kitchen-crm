// T-HISTORY: the owner-approved near-match pass (12 Nov 2026), run AFTER the months are imported. An older order (no
// invoice) that the exact rule and the tie-break rules could not place is matched to an imported invoice order when both
// have the same phone and (a) the same day and a total within Rs 250, (b) a day or two apart with the same total, or
// (c) a day or two apart and a total within Rs 250 -- and the pair is one-to-one (src/lib/history/near-match.ts).
// The invoice order already exists, so the older order is SUPERSEDED by it (kept, marked, left out of totals); it is never
// deleted and never gets the invoice number. Agent sales (SEED) are not touched. One transaction; safe to run again.

import type { PrismaClient } from "@/generated/prisma/client";
import { writeAudit } from "@/lib/audit";
import { chunksOf, recomputeLedgerTotals } from "@/lib/etaps/customer-totals";
import { breakdownUnmatched, type Candidate, type Older } from "@/lib/history/near-match";
import { karachiDateKey } from "@/lib/time";

export type NearPassResult = { considered: number; pairs: number; byReason: Record<string, number> };

export async function applyNearMatches(db: PrismaClient, opts: { actorId: string | null; tolerance?: number; dryRun?: boolean }): Promise<NearPassResult> {
  const tolerance = opts.tolerance ?? 250;
  const older = await db.order.findMany({
    where: { invoiceNo: null, supersededById: null, voidedAt: null, source: "CSV", isSynthetic: false },
    select: { id: true, orderDate: true, totalAmount: true, customer: { select: { phoneE164: true } } },
  });
  const olderList: Older[] = older.map((o) => ({ id: o.id, phone: o.customer.phoneE164, day: karachiDateKey(o.orderDate), total: Number(o.totalAmount) }));
  const phones = [...new Set(olderList.map((o) => o.phone).filter((p): p is string => !!p))];

  // candidates: invoice orders made by the history import that are not replacements, cancelled or already the target of a replacement
  const candidates: Candidate[] = [];
  const idByInvoice = new Map<string, { id: string; customerId: string }>();
  for (const part of chunksOf(phones, 3000)) {
    const rows = await db.order.findMany({
      where: { customer: { phoneE164: { in: part } }, historyChunkId: { not: null }, isReplacement: false, voidedAt: null, supersedes: { none: {} } },
      select: { id: true, invoiceNo: true, orderDate: true, totalAmount: true, state: true, customerId: true, customer: { select: { phoneE164: true } } },
    });
    for (const r of rows) {
      if (!r.invoiceNo) continue;
      idByInvoice.set(r.invoiceNo, { id: r.id, customerId: r.customerId });
      candidates.push({ invoice: r.invoiceNo, phone: r.customer.phoneE164!, day: karachiDateKey(r.orderDate), total: Number(r.totalAmount), kind: r.state === "CANCELLED" ? "CANCELLED" : "KEPT" });
    }
  }
  const b = breakdownUnmatched(olderList, candidates, tolerance);
  const byReason: Record<string, number> = {};
  for (const p of b.proposed) byReason[p.reason] = (byReason[p.reason] ?? 0) + 1;
  if (opts.dryRun || b.proposed.length === 0) return { considered: olderList.length, pairs: b.proposed.length, byReason };

  const olderById = new Map(older.map((o) => [o.id, o]));
  await db.$transaction(async (tx) => {
    const customers = new Set<string>();
    for (const p of b.proposed) {
      const target = idByInvoice.get(p.invoice)!;
      await tx.order.update({ where: { id: p.olderId }, data: { supersededById: target.id } });
      customers.add(target.customerId);
      void olderById;
    }
    await recomputeLedgerTotals(tx, [...customers]);
    await writeAudit(tx, {
      actorId: opts.actorId, action: "HISTORY_NEAR_MATCHES_APPLIED", targetType: "Order", targetId: null,
      metadata: { pairs: b.proposed.length, byReason, tolerance, olderOrderIds: b.proposed.map((p) => p.olderId) },
    });
  }, { timeout: 300_000 });
  return { considered: olderList.length, pairs: b.proposed.length, byReason };
}
