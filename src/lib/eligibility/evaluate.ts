// Who may be contacted today (requirements 7, docs/PLAN.md section 7). One pure function used by the lists, the call
// workspace safety check, the WhatsApp list and the "why was this phone excluded" page. It collects EVERY reason, not just
// the first, each with a plain sentence and the day it ends when it ends by itself. No database access.
//
// Day arithmetic uses Karachi calendar days. "Within N days" means fewer than N whole days have passed: with the default
// 14, an order 13 days ago still blocks and one 14 days ago does not (the same cut-off the old assignment engine used).
// "Recently called" counts only calls that CONNECTED; unanswered and busy attempts follow their own retry rules.

import { isDueForReorder } from "@/lib/eligibility/due";
import type { Channel, EligibilityConfig, EligibilityInput, EligibilityResult, Group, OrderFact, Reason } from "@/lib/eligibility/types";
import { STOP_REASON_LABELS } from "@/lib/rules/types";
import { isNoAnswerKey } from "@/lib/team/dispositions";
import { addCalendarDays, daysBetweenDateKeys, karachiDateKey, type DateKey } from "@/lib/time";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const dayText = (key: DateKey) => `${Number(key.slice(8, 10))} ${MONTHS[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

const PAUSE_WORDS: Record<string, string> = {
  ORDER_FROM_WEBSITE: "said they will order from the website",
  NOT_INTERESTED: "not interested",
  ALREADY_USING: "already using another product",
  NO_ANSWER: "no answer three times in a row",
  DETAILS_ON_WHATSAPP: "asked for details on WhatsApp",
};
const pauseWords = (key: string | null) => (key ? (PAUSE_WORDS[key] ?? key.toLowerCase().replace(/_/g, " ")) : "paused");

const ISNT_A_SALE = (o: OrderFact) => o.isReplacement || o.isSynthetic || o.state === "CANCELLED" || o.state === "RETURNED";
const isFinal = (o: OrderFact) => o.state === "DELIVERED" || o.state === "RETURNED" || o.state === "CANCELLED";
const BOTH: Channel[] = ["CALL", "WHATSAPP"];

export function evaluateEligibility(input: EligibilityInput, config: EligibilityConfig, now: Date, channel: Channel): EligibilityResult {
  const today = karachiDateKey(now);
  const reasons: Reason[] = [];
  const add = (r: Reason) => reasons.push(r);
  const ageDays = (at: Date) => daysBetweenDateKeys(karachiDateKey(at), today);

  // 1. phone
  if (input.customer.phoneStatus === "INVALID" || !input.customer.phoneE164) {
    add({ code: "INVALID_PHONE", label: "Invalid phone number", detail: "The phone number is not a usable Pakistani mobile number, so this customer cannot be contacted.", until: null, blocks: BOTH });
  }
  if (input.customer.isTestPhone) {
    add({ code: "TEST_PHONE", label: "Test phone number", detail: "This is on the list of test phone numbers and is ignored everywhere.", until: null, blocks: BOTH });
  }

  // 2. Stop list: one reason per active entry
  for (const entry of input.stopEntries) {
    add({
      code: "STOP_LIST", label: `Stop list: ${STOP_REASON_LABELS[entry.reason]}`,
      detail: `On the Stop list (${STOP_REASON_LABELS[entry.reason]}) since ${dayText(karachiDateKey(entry.addedAt))}${entry.note ? `: “${entry.note}”` : ""}. Only a manager can take them off.`,
      until: null, blocks: BOTH,
    });
  }

  // 3. a sale in progress
  for (const sale of input.pendingSales) {
    if (sale.status !== "PENDING" || sale.expiresAfter < today) continue;
    add({
      code: "PENDING_SALE", label: "Pending sale",
      detail: `Pending sale${sale.agentName ? ` from ${sale.agentName}` : ""}, expected to be punched on ${dayText(sale.expectedPunchDate)}; it ends on ${dayText(sale.expiresAfter)} if no order appears.`,
      until: sale.expiresAfter, blocks: BOTH,
    });
  }
  if (!config.pendingSalesMode) {
    // until pending sales exist, an agent's "Ordered" outcome or the order it created counts as a sale
    const recentCall = input.calls.filter((c) => !c.voided && c.outcomeKey === "ORDERED" && ageDays(c.at) < config.recentOrderDays).sort((a, b) => b.at.getTime() - a.at.getTime())[0];
    const recentFake = input.orders.filter((o) => o.isSynthetic && ageDays(o.orderDate) < config.recentOrderDays).sort((a, b) => b.orderDate.getTime() - a.orderDate.getTime())[0];
    const at = [recentCall?.at, recentFake?.orderDate].filter((d): d is Date => !!d).sort((a, b) => b.getTime() - a.getTime())[0];
    if (at) {
      const until = addCalendarDays(karachiDateKey(at), config.recentOrderDays);
      add({ code: "LEGACY_CALL_SALE", label: "Recent sale by an agent", detail: `An agent recorded an order from this customer on ${dayText(karachiDateKey(at))}; not contacted for ${plural(config.recentOrderDays, "day")} after an order (ends ${dayText(until)}).`, until, blocks: BOTH });
    }
  }

  // 4. orders
  const sales = input.orders.filter((o) => !ISNT_A_SALE(o)).sort((a, b) => b.orderDate.getTime() - a.orderDate.getTime());
  if (sales[0] && ageDays(sales[0].orderDate) < config.recentOrderDays) {
    const until = addCalendarDays(karachiDateKey(sales[0].orderDate), config.recentOrderDays);
    add({
      code: "RECENT_ORDER", label: "Ordered recently",
      detail: `Ordered ${plural(ageDays(sales[0].orderDate), "day")} ago (${dayText(karachiDateKey(sales[0].orderDate))}, any channel); not contacted for ${plural(config.recentOrderDays, "day")} after an order, so this ends on ${dayText(until)}.`,
      until, blocks: BOTH,
    });
  }
  const open = input.orders.filter((o) => !o.isSynthetic && !isFinal(o));
  if (open.length > 0) {
    const newest = open.sort((a, b) => b.orderDate.getTime() - a.orderDate.getTime())[0];
    add({
      code: "ORDER_IN_PROGRESS", label: "Order in progress",
      detail: `${plural(open.length, "order")} still on its way or without a final status (latest ${dayText(karachiDateKey(newest.orderDate))}${newest.isReplacement ? ", a replacement" : ""}). Contact waits until it is delivered, returned or cancelled.`,
      until: null, blocks: BOTH,
    });
  }

  // 5. called recently: only calls that connected
  const connected = input.calls
    .filter((c) => !c.voided && (c.result ? c.result === "CONNECTED" : !isNoAnswerKey(c.outcomeKey) && c.outcomeKey !== "BUSY"))
    .sort((a, b) => b.at.getTime() - a.at.getTime())[0];
  if (connected && now.getTime() - connected.at.getTime() < config.recentlyCalledDays * 86_400_000) {
    const until = addCalendarDays(karachiDateKey(connected.at), config.recentlyCalledDays);
    add({
      code: "RECENTLY_CALLED", label: "Spoken to recently",
      detail: `Spoke with the customer on ${dayText(karachiDateKey(connected.at))}; not called again for ${plural(config.recentlyCalledDays, "day")} (ends ${dayText(until)}). Unanswered and busy calls do not count here.`,
      until, blocks: BOTH,
    });
  }

  // 6. pauses set by a disposition, each for its own channel
  const website = input.pauses.reasonKey === "ORDER_FROM_WEBSITE";
  if (input.pauses.callUntil && today < input.pauses.callUntil) {
    add({
      code: website ? "WEBSITE_WAIT" : "PAUSED", label: website ? "Waiting for a website order" : "Paused for calls",
      detail: `No calls until ${dayText(input.pauses.callUntil)}: ${pauseWords(input.pauses.reasonKey)}.`, until: input.pauses.callUntil, blocks: ["CALL"],
    });
  }
  if (input.pauses.whatsappUntil && today < input.pauses.whatsappUntil) {
    add({
      code: website ? "WEBSITE_WAIT" : "PAUSED", label: website ? "Waiting for a website order" : "Paused for WhatsApp",
      detail: `No bulk WhatsApp until ${dayText(input.pauses.whatsappUntil)}: ${pauseWords(input.pauses.reasonKey)}.`, until: input.pauses.whatsappUntil, blocks: ["WHATSAPP"],
    });
  }

  // 7. a cancelled or returned last order routes the customer to the follow-up group (it does not block)
  let group: Group = "NORMAL";
  const lastReal = input.orders.filter((o) => !o.isReplacement && !o.isSynthetic).sort((a, b) => b.orderDate.getTime() - a.orderDate.getTime())[0];
  if (lastReal && (lastReal.state === "CANCELLED" || lastReal.state === "RETURNED")) {
    group = "RETURN_FOLLOWUP";
    add({
      code: "LAST_ORDER_CANCELLED_OR_RETURNED", label: "Last order cancelled or returned",
      detail: `The last order (${dayText(karachiDateKey(lastReal.orderDate))}) was ${lastReal.state.toLowerCase()}. The customer is not excluded, but belongs to the separate follow-up group, not the normal lists.`,
      until: null, blocks: [],
    });
  }

  // 8. never both channels on the same day
  if (channel === "CALL" && input.today.inWhatsappList) {
    add({ code: "IN_WHATSAPP_LIST_TODAY", label: "In today's WhatsApp list", detail: "The customer is in today's WhatsApp list, so they are not also given to an agent today.", until: addCalendarDays(today, 1), blocks: ["CALL"] });
  }
  if (channel === "WHATSAPP" && input.today.inAgentList) {
    add({ code: "IN_AGENT_LIST_TODAY", label: "In an agent's list today", detail: "The customer is in an agent's call list today, so they are not also messaged on WhatsApp today.", until: addCalendarDays(today, 1), blocks: ["WHATSAPP"] });
  }

  // 9. WhatsApp only
  const due = isDueForReorder(input.orders, now, config);
  if (channel === "WHATSAPP") {
    if (input.customer.controlGroup) {
      add({ code: "CONTROL_GROUP", label: "Control group", detail: "This customer is in the control group, which is deliberately not messaged so the effect of the messages can be measured.", until: null, blocks: ["WHATSAPP"] });
    }
    if (input.whatsappExcluded) {
      add({ code: "WHATSAPP_EXCLUDED", label: "Regular customer of an agent", detail: `On an agent's regular-customer list (${input.whatsappExcluded.label}) since ${dayText(karachiDateKey(input.whatsappExcluded.since))}, so not messaged on WhatsApp. A manager can remove them from the list.`, until: null, blocks: ["WHATSAPP"] });
    }
    const gap = config.whatsappMinGapDays ?? 0;
    if (gap > 0 && input.lastWhatsappSentAt && ageDays(input.lastWhatsappSentAt) < gap) {
      const until = addCalendarDays(karachiDateKey(input.lastWhatsappSentAt), gap);
      add({ code: "RECENTLY_MESSAGED", label: "Messaged recently", detail: `In a WhatsApp file sent on ${dayText(karachiDateKey(input.lastWhatsappSentAt))}; not messaged again for ${plural(gap, "day")} (ends ${dayText(until)}). Agents can still call.`, until, blocks: ["WHATSAPP"] });
    }
    const o = input.ownership;
    if (o && o.ownerOnDuty && o.protectedUntil && today < o.protectedUntil) {
      add({ code: "OWNER_PROTECTION", label: "Their agent still has time to call", detail: `${o.ownerName} owns this customer and is on duty; WhatsApp waits until ${dayText(o.protectedUntil)} so they can call first.`, until: o.protectedUntil, blocks: ["WHATSAPP"] });
    }
    if (!due.due) {
      add({ code: "NOT_DUE", label: "Not due to reorder", detail: due.detail, until: due.reason === "NOT_YET_DUE" ? due.dueOn : null, blocks: ["WHATSAPP"] });
    }
  }

  const relevant = reasons.filter((r) => r.blocks.length === 0 || r.blocks.includes(channel));
  return { channel, eligible: !relevant.some((r) => r.blocks.includes(channel)), group, reasons: relevant, explain: relevant.map((r) => r.detail), due };
}

export function evaluateBoth(input: EligibilityInput, config: EligibilityConfig, now: Date): Record<Channel, EligibilityResult> {
  return { CALL: evaluateEligibility(input, config, now, "CALL"), WHATSAPP: evaluateEligibility(input, config, now, "WHATSAPP") };
}
