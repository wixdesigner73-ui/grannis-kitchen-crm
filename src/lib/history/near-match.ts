// T-HISTORY: what to do with older CRM orders (no invoice) that the exact rule (same phone, same Karachi day, same
// total, one-to-one) could not match. Nothing is applied here. The result is shown to the owner, who approves the
// near-match rule before any apply. Pure.
//
// PROPOSED NEAR-MATCH RULE (one-to-one): an older order matches a history order if both have the same phone and
//   (a) the same day and a total that differs by at most `tolerance` (default Rs 250, a delivery charge), or
//   (b) a day 1 or 2 apart and the same total, or
//   (c) a day 1 or 2 apart and a total that differs by at most `tolerance`,
// AND the pair is the only candidate for both sides. Exact matches are taken first and are never re-used.

export type Candidate = { invoice: string; phone: string; day: string; total: number; kind: "KEPT" | "DRAFT" | "MERGED" | "CANCELLED" };
export type Older = { id: string; phone: string | null; day: string; total: number };

export type NearReason = "EXACT_BUT_AMBIGUOUS" | "SAME_DAY_TOTAL_OFF" | "DAYS_APART_SAME_TOTAL" | "DAYS_APART_TOTAL_OFF" | "DRAFT_ROW" | "MERGED_ROW" | "CANCELLED_ROW" | "NOTHING";

const dayNumber = (key: string) => Math.round(Date.UTC(+key.slice(0, 4), +key.slice(5, 7) - 1, +key.slice(8, 10)) / 86_400_000);
const cents = (n: number) => Math.round(n * 100);

export function nearReason(o: Older, c: Candidate, tolerance: number): NearReason | null {
  if (!o.phone || o.phone !== c.phone) return null;
  const days = Math.abs(dayNumber(o.day) - dayNumber(c.day));
  const diff = Math.abs(cents(o.total) - cents(c.total));
  const sameTotal = diff === 0;
  const near = diff <= cents(tolerance);
  if (c.kind === "KEPT") {
    if (days === 0 && sameTotal) return "EXACT_BUT_AMBIGUOUS"; // the exact rule already looked at this pair and found it not one-to-one
    if (days === 0 && !sameTotal && near) return "SAME_DAY_TOTAL_OFF";
    if (days >= 1 && days <= 2 && sameTotal) return "DAYS_APART_SAME_TOTAL";
    if (days >= 1 && days <= 2 && near) return "DAYS_APART_TOTAL_OFF";
    return null;
  }
  if (days <= 2 && near) return c.kind === "DRAFT" ? "DRAFT_ROW" : c.kind === "MERGED" ? "MERGED_ROW" : "CANCELLED_ROW";
  return null;
}

export type Breakdown = {
  counts: Record<NearReason, number>;
  proposed: { olderId: string; invoice: string; reason: NearReason }[]; // one-to-one near matches the owner may approve
  ambiguousNear: string[]; // older ids with more than one near candidate, or a candidate shared with another older order
};

// `older`: the unmatched and ambiguous older orders. `candidates`: all history rows (kept or skipped) not already taken by an exact match.
export function breakdownUnmatched(older: readonly Older[], candidates: readonly Candidate[], tolerance = 250): Breakdown {
  const byPhone = new Map<string, Candidate[]>();
  for (const c of candidates) (byPhone.get(c.phone) ?? byPhone.set(c.phone, []).get(c.phone)!).push(c);

  const counts: Record<NearReason, number> = {
    EXACT_BUT_AMBIGUOUS: 0, SAME_DAY_TOTAL_OFF: 0, DAYS_APART_SAME_TOTAL: 0, DAYS_APART_TOTAL_OFF: 0, DRAFT_ROW: 0, MERGED_ROW: 0, CANCELLED_ROW: 0, NOTHING: 0,
  };
  const order: NearReason[] = ["EXACT_BUT_AMBIGUOUS", "SAME_DAY_TOTAL_OFF", "DAYS_APART_SAME_TOTAL", "DAYS_APART_TOTAL_OFF", "DRAFT_ROW", "MERGED_ROW", "CANCELLED_ROW"];
  const found = new Map<string, { c: Candidate; reason: NearReason }[]>(); // older id -> KEPT candidates
  for (const o of older) {
    const list = (o.phone ? byPhone.get(o.phone) : undefined) ?? [];
    const hits: { c: Candidate; reason: NearReason }[] = [];
    for (const c of list) { const r = nearReason(o, c, tolerance); if (r) hits.push({ c, reason: r }); }
    const best = order.find((r) => hits.some((h) => h.reason === r)) ?? "NOTHING";
    counts[best]++;
    const kept = hits.filter((h) => h.c.kind === "KEPT" && h.reason !== "EXACT_BUT_AMBIGUOUS");
    if (kept.length) found.set(o.id, kept);
  }

  // one-to-one: the older order has exactly one KEPT candidate and that candidate is wanted by exactly one older order
  const wanted = new Map<string, number>();
  for (const hits of found.values()) for (const h of hits) wanted.set(h.c.invoice, (wanted.get(h.c.invoice) ?? 0) + 1);
  const proposed: Breakdown["proposed"] = [];
  const ambiguousNear: string[] = [];
  for (const [id, hits] of found) {
    if (hits.length === 1 && wanted.get(hits[0].c.invoice) === 1) proposed.push({ olderId: id, invoice: hits[0].c.invoice, reason: hits[0].reason });
    else ambiguousNear.push(id);
  }
  return { counts, proposed, ambiguousNear };
}
