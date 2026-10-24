// A status word the manager has just mapped (docs/PLAN.md 5.8): save it in the map and give every order that
// is waiting on that word its state. Matching ignores case and extra spaces, like the upload does.

import type { Prisma } from "@/generated/prisma/client";
import { deliveryStatusText } from "@/lib/etaps/apply-upload";
import { recomputeLedgerTotals } from "@/lib/etaps/customer-totals";
import { normaliseStatusWord, type OrderState } from "@/lib/ledger/order-state";

export const MAPPABLE_STATES = ["OPEN", "SHIPPED", "DELIVERED", "RETURNED", "CANCELLED"] as const;
export type MappableState = (typeof MAPPABLE_STATES)[number];

export function isMappableState(value: unknown): value is MappableState {
  return typeof value === "string" && (MAPPABLE_STATES as readonly string[]).includes(value);
}

type Tx = Prisma.TransactionClient;

// The word and its states before and after, for the audit log.
export async function mapStatusWord(tx: Tx, rawWord: string, state: MappableState, note: string | null) {
  const word = normaliseStatusWord(rawWord);
  if (word === "" || word.length > 60) throw new Error("not a usable status word");
  const before = await tx.orderStatusMap.findUnique({ where: { rawValue: word } });
  await tx.orderStatusMap.upsert({ where: { rawValue: word }, create: { rawValue: word, state, note }, update: { state, note: note ?? before?.note ?? null } });

  // every order still waiting on this word (UNMAPPED) gets the state; the legacy delivery text follows it
  const rows = await tx.$queryRaw<{ customerId: string }[]>`
    UPDATE "Order" SET "state" = ${state}::"OrderState", "deliveryStatus" = ${deliveryStatusText(state as OrderState)}
    WHERE "invoiceNo" IS NOT NULL AND "state" = 'UNMAPPED'
      AND lower(regexp_replace(btrim("statusRaw"), '[[:space:]]+', ' ', 'g')) = ${word}
    RETURNING "customerId"`;
  const customerIds = [...new Set(rows.map((r) => r.customerId))];
  await recomputeLedgerTotals(tx, customerIds);
  return { word, before: before?.state ?? null, ordersUpdated: rows.length, customersRecalculated: customerIds.length };
}
