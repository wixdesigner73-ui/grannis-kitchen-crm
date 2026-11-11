// T-HISTORY: two tie-break rules for older orders (no invoice) that the exact rule refused as ambiguous
// (owner decision, 12 Nov 2026). Pure. An older order and an invoice are compared on phone, Karachi day and total.
//   (b) k older orders and k invoices share phone, day and total: pair them one-to-one in time order;
//   (a) otherwise, if exactly as many NON-cancelled invoices as older orders: pair those, in time order
//       (so an older order that fits both a cancelled and a non-cancelled invoice takes the non-cancelled one).
// One invoice is never given to two older orders. A group that holds an agent sale (SEED) is left alone: those
// are only reported. Anything else stays ambiguous and is listed.

import { karachiDateKey } from "@/lib/time";

export type TieLegacy = { id: string; phone: string | null; orderDate: Date; total: number; isCallCreated: boolean };
export type TieSale = { invoiceNo: string; phone: string; orderDate: Date; total: number; cancelled: boolean };
export type TiePair = { legacyOrderId: string; invoiceNo: string; rule: "TIME_ORDER" | "NON_CANCELLED" };

const key = (phone: string, date: Date, total: number) => `${phone}|${karachiDateKey(date)}|${Math.round(total * 100)}`;

export function tieBreak(ambiguous: readonly TieLegacy[], sales: readonly TieSale[], taken: Set<string> = new Set()): { pairs: TiePair[]; left: string[] } {
  const groups = new Map<string, { legacy: TieLegacy[]; sales: TieSale[] }>();
  const grab = (k: string) => groups.get(k) ?? groups.set(k, { legacy: [], sales: [] }).get(k)!;
  for (const l of ambiguous) if (l.phone) grab(key(l.phone, l.orderDate, l.total)).legacy.push(l);
  for (const s of sales) { const g = groups.get(key(s.phone, s.orderDate, s.total)); if (g && !taken.has(s.invoiceNo)) g.sales.push(s); }

  const pairs: TiePair[] = [];
  const done = new Set<string>();
  for (const g of groups.values()) {
    if (g.legacy.length === 0 || g.legacy.some((l) => l.isCallCreated)) continue;
    const L = [...g.legacy].sort((a, b) => a.orderDate.getTime() - b.orderDate.getTime() || a.id.localeCompare(b.id));
    const byTime = (a: TieSale, b: TieSale) => a.orderDate.getTime() - b.orderDate.getTime() || a.invoiceNo.localeCompare(b.invoiceNo);
    const all = [...g.sales].sort(byTime);
    const open = all.filter((s) => !s.cancelled);
    let chosen: TieSale[] | null = null;
    let rule: TiePair["rule"] = "TIME_ORDER";
    if (all.length === L.length) chosen = all;
    else if (open.length === L.length) { chosen = open; rule = "NON_CANCELLED"; }
    if (!chosen) continue;
    chosen.forEach((s, i) => {
      if (taken.has(s.invoiceNo)) return; // never twice
      taken.add(s.invoiceNo);
      pairs.push({ legacyOrderId: L[i].id, invoiceNo: s.invoiceNo, rule });
      done.add(L[i].id);
    });
  }
  return { pairs, left: ambiguous.filter((l) => !done.has(l.id)).map((l) => l.id) };
}
