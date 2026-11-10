import { prisma } from "@/lib/prisma";

// Joins through CampaignMember in SQL rather than materializing a customerId
// IN-list in Node — a broad segment campaign (e.g. "Lost" alone is 20k+
// customers) blows past Postgres's bound-parameter limit if you try to pass
// that many ids as query params.
export async function getCampaignPerformance(campaignId: string, since: Date) {
  const [[targetRow], [callRow], [revenueRow]] = await Promise.all([
    prisma.$queryRaw<{ target: bigint }[]>`
      SELECT COUNT(*)::bigint AS target
      FROM "CampaignMember" cm
      WHERE cm."campaignId" = ${campaignId}
    `,
    prisma.$queryRaw<{ calls: bigint; connected: bigint }[]>`
      SELECT
        COUNT(*)::bigint AS calls,
        COUNT(*) FILTER (WHERE cl."outcomeKey" != 'NO_ANSWER')::bigint AS connected
      FROM "CampaignMember" cm
      JOIN "CallLog" cl ON cl."customerId" = cm."customerId"
      WHERE cm."campaignId" = ${campaignId} AND cl."createdAt" >= ${since}
    `,
    prisma.$queryRaw<{ orders: bigint; revenue: number }[]>`
      SELECT
        COUNT(*)::bigint AS orders,
        COALESCE(SUM(o."totalAmount"), 0)::float AS revenue
      FROM "CampaignMember" cm
      JOIN "CallLog" cl ON cl."customerId" = cm."customerId"
      JOIN "Order" o ON o.id = cl."resultingOrderId"
      WHERE cm."campaignId" = ${campaignId} AND cl."createdAt" >= ${since} AND cl."resultingOrderId" IS NOT NULL AND o."voidedAt" IS NULL
    `,
  ]);

  const target = Number(targetRow?.target ?? 0);
  const calls = Number(callRow?.calls ?? 0);
  const connected = Number(callRow?.connected ?? 0);
  const orders = Number(revenueRow?.orders ?? 0);
  const revenue = Number(revenueRow?.revenue ?? 0);
  const conversionRate = calls > 0 ? Math.round((orders / calls) * 1000) / 10 : 0;

  return { target, calls, connected, orders, revenue, conversionRate };
}
