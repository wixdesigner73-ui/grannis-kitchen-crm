import { Prisma } from "@/generated/prisma/client";
import { computePriorityScore, computeSegment, type SegmentThresholds } from "@/lib/scoring";
import { getSetting } from "@/lib/settings/store";

type DbClient = Prisma.TransactionClient;

// The SEGMENT_THRESHOLDS setting (registry: src/lib/settings/registry.ts): the saved
// values merged over the defaults, or the defaults if nothing valid is saved.
export async function loadSegmentThresholds(db: DbClient): Promise<SegmentThresholds> {
  return getSetting("SEGMENT_THRESHOLDS", db);
}

export async function recomputeCustomerScore(
  db: DbClient,
  customerId: string,
  thresholds?: SegmentThresholds
) {
  const customer = await db.customer.findUniqueOrThrow({
    where: { id: customerId },
    select: { totalOrders: true, lifetimeValue: true, lastOrderDate: true, averageReorderDays: true },
  });

  const input = {
    totalOrders: customer.totalOrders,
    lifetimeValue: Number(customer.lifetimeValue),
    lastOrderDate: customer.lastOrderDate,
    averageReorderDays: customer.averageReorderDays,
  };
  const resolvedThresholds = thresholds ?? (await loadSegmentThresholds(db));

  await db.customer.update({
    where: { id: customerId },
    data: {
      segment: computeSegment(input, resolvedThresholds),
      priorityScore: computePriorityScore(input),
    },
  });
}

export async function recomputeAllCustomerScores(db: DbClient) {
  const thresholds = await loadSegmentThresholds(db);
  const customers = await db.customer.findMany({
    select: { id: true, totalOrders: true, lifetimeValue: true, lastOrderDate: true, averageReorderDays: true },
  });

  let updated = 0;
  const batchSize = 8;
  for (let i = 0; i < customers.length; i += batchSize) {
    const batch = customers.slice(i, i + batchSize);
    await Promise.all(
      batch.map((customer) =>
        db.customer.update({
          where: { id: customer.id },
          data: {
            segment: computeSegment(
              {
                totalOrders: customer.totalOrders,
                lifetimeValue: Number(customer.lifetimeValue),
                lastOrderDate: customer.lastOrderDate,
                averageReorderDays: customer.averageReorderDays,
              },
              thresholds
            ),
            priorityScore: computePriorityScore({
              totalOrders: customer.totalOrders,
              lifetimeValue: Number(customer.lifetimeValue),
              lastOrderDate: customer.lastOrderDate,
              averageReorderDays: customer.averageReorderDays,
            }),
          },
        })
      )
    );
    updated += batch.length;
  }
  return updated;
}
