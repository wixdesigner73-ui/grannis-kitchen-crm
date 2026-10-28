import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/dal";
import { can } from "@/lib/permissions";
import { isSwitchOn } from "@/lib/settings/store";
import { dayText, evaluateBoth } from "@/lib/eligibility/evaluate";
import { findCustomerByPhone, loadEligibilityConfig, loadEligibilityInput } from "@/lib/eligibility/load";
import type { Channel, EligibilityResult } from "@/lib/eligibility/types";
import { normalizePhone } from "@/lib/phone";
import { formatKarachi, karachiDateKey } from "@/lib/time";

// "Why is this phone number (not) contacted?" Type a number and see every reason, the data behind it and when each
// reason ends, for calls and for WhatsApp. The same function (src/lib/eligibility) will decide the daily lists, the
// WhatsApp list and the call workspace, so what is shown here is what those will do. Owner and Manager.
export default async function EligibilityPage({ searchParams }: { searchParams: Promise<{ phone?: string }> }) {
  const session = await requirePermission("eligibility.explain");
  const typed = ((await searchParams).phone ?? "").slice(0, 40).trim();
  const [ledgerOn, rulesOn] = await Promise.all([isSwitchOn("LEDGER_MODE", prisma), isSwitchOn("RULES_MODE", prisma)]);

  let problem: string | null = null;
  let loaded: Awaited<ReturnType<typeof loadEligibilityInput>> = null;
  let results: Record<Channel, EligibilityResult> | null = null;
  const now = new Date();
  if (typed) {
    const phone = normalizePhone(typed);
    if (phone.status !== "VALID") problem = "That is not a usable Pakistani mobile number. Type it like 0300-1234567 or +92 300 1234567.";
    else {
      const found = await findCustomerByPhone(prisma, typed);
      if (!found) problem = "No customer in the CRM has that phone number.";
      else {
        loaded = await loadEligibilityInput(prisma, found.id, now);
        if (loaded) results = evaluateBoth(loaded, await loadEligibilityConfig(prisma), now);
      }
    }
  }

  const card = "rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-4 shadow-sm space-y-3";
  const th = "py-1 pr-4 text-xs font-medium text-slate-500 dark:text-slate-400";
  const td = "py-1.5 pr-4 align-top text-sm text-slate-700 dark:text-slate-200";

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900 dark:text-slate-100">Who may be contacted</h1>
        <p className="mt-1 max-w-3xl text-sm text-slate-600 dark:text-slate-300">
          Type a phone number to see why that customer is, or is not, called or messaged today: every reason, the facts behind it, and the day each one ends.
        </p>
      </div>

      <form method="get" className="flex items-center gap-2">
        <input name="phone" defaultValue={typed} placeholder="0300-1234567" aria-label="Phone number" className="w-64 rounded-md border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-700 px-3 py-2 text-sm text-slate-900 dark:text-slate-100" />
        <button type="submit" className="rounded-md bg-slate-900 dark:bg-slate-200 px-4 py-2 text-sm font-medium text-white dark:text-slate-900">
          Explain
        </button>
      </form>

      {(!ledgerOn || !rulesOn) && (
        <p className="rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-900/20 px-4 py-2 text-sm text-amber-900 dark:text-amber-200">
          {!ledgerOn && "The etaps ledger is off, so order facts come from the older import and the Orders-in-progress rules may be incomplete. "}
          {!rulesOn && "The new disposition rules are off, so pauses and the Stop list only reflect what the old system recorded."}
        </p>
      )}

      {problem && <p className="text-sm text-red-700 dark:text-red-400">{problem}</p>}

      {loaded && results && (
        <>
          <div className={card}>
            <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">{loaded.customer.name}</h2>
            <p className="text-sm text-slate-600 dark:text-slate-300">
              {loaded.customer.phoneE164 ?? "no valid number"}
              {can(session.user.effectiveRole, "legacyAdmin.area") && (
                <>
                  {" · "}
                  <Link href={`/admin/customers/${loaded.customer.id}`} className="underline">
                    open the customer
                  </Link>
                </>
              )}
              {results.CALL.group === "RETURN_FOLLOWUP" ? " · belongs to the return follow-up group" : ""}
            </p>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            {(["CALL", "WHATSAPP"] as const).map((channel) => {
              const r = results![channel];
              return (
                <section key={channel} className={card} aria-label={channel === "CALL" ? "Calls" : "WhatsApp"}>
                  <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">{channel === "CALL" ? "Calls" : "WhatsApp"}</h3>
                  <p className={`text-sm font-medium ${r.eligible ? "text-green-700 dark:text-green-400" : "text-red-700 dark:text-red-400"}`}>
                    {r.eligible ? (channel === "CALL" ? "May be called today" : "May be messaged today") : channel === "CALL" ? "Not called today" : "Not messaged today"}
                  </p>
                  {r.reasons.length === 0 ? (
                    <p className="text-sm text-slate-600 dark:text-slate-300">Nothing is in the way.</p>
                  ) : (
                    <ul className="space-y-2">
                      {r.reasons.map((reason, i) => (
                        <li key={i} className="text-sm text-slate-700 dark:text-slate-200">
                          <span className="font-medium">{reason.label}.</span> {reason.detail}
                          {reason.until && <span className="text-slate-500 dark:text-slate-400"> Ends {dayText(reason.until)}.</span>}
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              );
            })}
          </div>

          <section className={card}>
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">Reorder timing</h3>
            <p className="text-sm text-slate-700 dark:text-slate-200">{results.CALL.due.detail}</p>
          </section>

          <section className={card}>
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">Orders the rules looked at</h3>
            {loaded.orders.length === 0 ? (
              <p className="text-sm text-slate-600 dark:text-slate-300">No orders.</p>
            ) : (
              <table className="min-w-full text-left">
                <thead>
                  <tr>
                    <th className={th}>Date</th>
                    <th className={th}>Status</th>
                    <th className={th}>Channel</th>
                    <th className={th}>Total</th>
                    <th className={th}>Note</th>
                  </tr>
                </thead>
                <tbody>
                  {loaded.orders.slice(0, 15).map((o) => (
                    <tr key={o.id} className="border-t border-slate-100 dark:border-slate-700/50">
                      <td className={td}>{formatKarachi(o.orderDate).slice(0, 10)}</td>
                      <td className={td}>{o.state.toLowerCase()}</td>
                      <td className={td}>{o.channel && o.channel !== "UNKNOWN" ? o.channel.toLowerCase() : ""}</td>
                      <td className={td}>Rs {Math.round(o.total).toLocaleString("en-US")}</td>
                      <td className={td}>{o.isSynthetic ? "recorded by an agent's call outcome" : o.isReplacement ? "replacement" : ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          <section className={card}>
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">Calls and holds</h3>
            {loaded.calls.length === 0 ? (
              <p className="text-sm text-slate-600 dark:text-slate-300">No calls logged.</p>
            ) : (
              <ul className="text-sm text-slate-700 dark:text-slate-200">
                {loaded.calls.slice(0, 10).map((c, i) => (
                  <li key={i}>
                    {formatKarachi(c.at)} · {c.outcomeKey.toLowerCase().replace(/_/g, " ")}
                    {c.result ? ` (${c.result.toLowerCase().replace("_", " ")})` : ""}
                  </li>
                ))}
              </ul>
            )}
            <p className="text-sm text-slate-700 dark:text-slate-200">
              Pauses: calls {loaded.pauses.callUntil ? `until ${dayText(loaded.pauses.callUntil)}` : "none"}; WhatsApp {loaded.pauses.whatsappUntil ? `until ${dayText(loaded.pauses.whatsappUntil)}` : "none"}.
              {loaded.stopEntries.length > 0 ? ` On the Stop list ${loaded.stopEntries.length} time${loaded.stopEntries.length === 1 ? "" : "s"} (${loaded.stopEntries.map((e) => `${dayText(karachiDateKey(e.addedAt))}`).join(", ")}).` : ""}
            </p>
          </section>
        </>
      )}
    </div>
  );
}
