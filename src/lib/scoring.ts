
// Configurable segmentation thresholds (spec §8). Defaults match the spec's
// example rules; admins can override via the Setting table (key
// "SEGMENT_THRESHOLDS") without a code change.
export const DEFAULT_SEGMENT_THRESHOLDS = {
  vipMinOrders: 8,
  vipMinLifetimeValue: 20000,
  loyalMinOrders: 5,
  regularMinOrders: 3,
  developingMinOrders: 2,
  dormantMinDays: 60,
  lostMinDays: 120,
  atRiskBufferDays: 5,
};

export type SegmentThresholds = typeof DEFAULT_SEGMENT_THRESHOLDS;

export type ScoreInput = {
  totalOrders: number;
  lifetimeValue: number;
  lastOrderDate: Date | null;
  averageReorderDays: number | null;
};

function daysBetween(a: Date, b: Date): number {
  return Math.floor((b.getTime() - a.getTime()) / 86_400_000);
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

// Recency (how long silent) takes precedence over order-count tiers: a
// customer who hasn't ordered in 6 months is "Lost" for calling purposes
// even if they were historically VIP (spec §10's "at risk"/reactivation logic).
export function computeSegment(input: ScoreInput, thresholds: SegmentThresholds = DEFAULT_SEGMENT_THRESHOLDS): string {
  const daysSinceLastOrder = input.lastOrderDate ? daysBetween(input.lastOrderDate, new Date()) : Infinity;

  if (daysSinceLastOrder >= thresholds.lostMinDays) return "Lost";
  if (daysSinceLastOrder >= thresholds.dormantMinDays) return "Dormant";

  const overdueThreshold =
    input.averageReorderDays !== null ? input.averageReorderDays + thresholds.atRiskBufferDays : null;
  if (overdueThreshold !== null && daysSinceLastOrder > overdueThreshold) return "At Risk";

  if (input.totalOrders >= thresholds.vipMinOrders || input.lifetimeValue >= thresholds.vipMinLifetimeValue) {
    return "VIP / Premium";
  }
  if (input.totalOrders >= thresholds.loyalMinOrders) return "Loyal";
  if (input.totalOrders >= thresholds.regularMinOrders) return "Regular";
  if (input.totalOrders >= thresholds.developingMinOrders) return "Developing";
  return "New Customer";
}

// Simple RFM-style priority score (spec §9): weighted blend of recency,
// frequency, monetary value, plus a bonus for being overdue against the
// customer's own reorder cycle. 0-100, an operational priority indicator
// (who to call first), not a customer-quality judgment.
export function computePriorityScore(input: ScoreInput): number {
  const daysSinceLastOrder = input.lastOrderDate ? daysBetween(input.lastOrderDate, new Date()) : 365;

  const recencyScore = clamp(100 - daysSinceLastOrder * 0.7, 0, 100);
  const frequencyScore = clamp(input.totalOrders * 10, 0, 100);
  const monetaryScore = clamp(input.lifetimeValue / 400, 0, 100);

  let overdueBoost = 0;
  if (input.averageReorderDays) {
    const overdueDays = daysSinceLastOrder - input.averageReorderDays;
    if (overdueDays > 0) overdueBoost = clamp(overdueDays * 2, 0, 100);
  }

  const score = recencyScore * 0.4 + frequencyScore * 0.3 + monetaryScore * 0.2 + overdueBoost * 0.1;
  return Math.round(clamp(score, 0, 100));
}
