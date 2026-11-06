import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/dal";
import { can } from "@/lib/permissions";
import { isSwitchOn } from "@/lib/settings/store";
import { defaultsPreview, hasChanges } from "@/lib/rules/defaults";
import { previewSwitchOn, ruleFromRow } from "@/lib/rules/db";
import { defaultsHash, switchHash } from "@/lib/rules/hashes";
import { STOP_REASON_LABELS } from "@/lib/rules/types";
import { ApplyDefaultsForm, RuleForm, TurnOnRulesForm } from "@/components/disposition-rule-forms";
import { AddTeamDispositionsForm } from "@/components/team-disposition-form";
import { planTeamDispositions, TEAM_DISPOSITIONS } from "@/lib/team/dispositions";
import { teamDispositionsHash } from "@/lib/team/dispositions-hash";

// What happens after each call outcome (requirements 5.1 and 5.4). The Owner and the Manager can change every rule and
// apply the agreed defaults after seeing exactly what changes; only the Owner turns the new rules on, after seeing what
// that will add. A change applies to calls made from then on, never to past calls. Checked again on the server.
type Notice = { notice?: string; n?: string; rules?: string; entries?: string };
const whole = (v: string | undefined) => (v !== undefined && /^\d{1,6}$/.test(v) ? Number(v) : 0);

const FIELD_LABELS: Record<string, string> = {
  retryMode: "Comes back", retryAfterMinutes: "Retry after (min)", pauseWorkingDays: "Pause (working days)", attemptsBeforeLongPause: "Attempts before longer pause",
  longPauseWorkingDays: "Longer pause (working days)", noteRequired: "Note required", reasonRequired: "Reason required", callbackRequired: "Callback required",
  stopReason: "Stop list reason", createsPendingSale: "Creates pending sale", earnsCommission: "Earns commission", pausesWhatsapp: "Pauses WhatsApp", isFixedStop: "Fixed stop",
};
const show = (v: unknown) => (v === null || v === undefined ? "none" : v === true ? "yes" : v === false ? "no" : String(v));

export default async function DispositionRulesPage({ searchParams }: { searchParams: Promise<Notice> }) {
  const session = await requirePermission("settings.rules");
  const q = await searchParams;
  const notice =
    q.notice === "defaults" ? `${whole(q.n)} rule${whole(q.n) === 1 ? "" : "s"} set to the agreed values.`
    : q.notice === "team" ? `${whole(q.n)} new disposition${whole(q.n) === 1 ? "" : "s"} added. Agents can pick ${whole(q.n) === 1 ? "it" : "them"} on the call screen now.`
    : q.notice === "on" ? `The new rules are on. ${whole(q.rules)} rule${whole(q.rules) === 1 ? "" : "s"} added, ${whole(q.entries)} customer${whole(q.entries) === 1 ? "" : "s"} added to the Stop list.`
    : null;

  const [rows, rulesOn] = await Promise.all([prisma.statusRule.findMany({ orderBy: { sortOrder: "asc" } }), isSwitchOn("RULES_MODE", prisma)]);
  const preview = defaultsPreview(rows.map(ruleFromRow));
  const changed = preview.filter(hasChanges);
  const isOwner = can(session.user.effectiveRole, "switches.manage");
  const teamPlan = planTeamDispositions(rows);
  const switchPreview = rulesOn ? null : await previewSwitchOn(prisma);
  const card = "rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-4 shadow-sm space-y-3";

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900 dark:text-slate-100">Disposition rules</h1>
        <p className="mt-1 max-w-3xl text-sm text-slate-600 dark:text-slate-300">
          What happens after each call outcome. “Day” means a working day (Monday to Saturday until the duty calendar exists). A change applies to calls made from now on, and every change is saved in the audit log with the old and new value.
        </p>
      </div>

      {notice && (
        <p role="status" className="rounded-lg border border-green-300 dark:border-green-700 bg-green-50 dark:bg-green-900/20 px-4 py-2 text-sm text-green-900 dark:text-green-200">
          {notice}
        </p>
      )}

      <section className={card}>
        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">The new rules are {rulesOn ? "ON" : "OFF"}</h2>
        {rulesOn ? (
          <p className="text-sm text-slate-700 dark:text-slate-200">Agents’ calls follow the rules below, and the Stop list is in use.</p>
        ) : (
          <>
            <p className="text-sm text-slate-700 dark:text-slate-200">
              While they are off, the call screen and the daily lists work exactly as before. You can prepare the rules below now; nothing changes for the agents until they are turned on.
            </p>
            {switchPreview && (
              <div className="text-sm text-slate-700 dark:text-slate-200">
                <p className="font-medium">Turning them on will, once and safely if repeated:</p>
                <ul className="mt-1 list-disc pl-5">
                  <li>add the outcomes {switchPreview.rulesToInsert.length > 0 ? switchPreview.rulesToInsert.map((r) => r.label).join(" and ") : "(already there)"};</li>
                  <li>
                    put {switchPreview.entriesToInsert.length} customer{switchPreview.entriesToInsert.length === 1 ? "" : "s"} who are blacklisted today on the Stop list (“don’t call again”) — {switchPreview.alreadyThere} already there; nobody is unblocked.
                  </li>
                </ul>
              </div>
            )}
            {isOwner && switchPreview ? <TurnOnRulesForm hash={switchHash(switchPreview)} /> : <p className="text-xs text-slate-500 dark:text-slate-400">Only the Owner can turn the new rules on.</p>}
          </>
        )}
      </section>

      <section className={card}>
        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">New dispositions: Power Off, Call Dropped During Conversation, Already Called</h2>
        {teamPlan.toInsert.length === 0 ? (
          <p className="text-sm text-slate-600 dark:text-slate-300">All three are already on the call screen.</p>
        ) : (
          <>
            <p className="max-w-3xl text-sm text-slate-700 dark:text-slate-200">
              Pressing the button adds {teamPlan.toInsert.map((r) => r.label).join(", ")} to the outcomes agents can choose. Nothing existing is changed.
              While the new rules are off, Power Off behaves like No Answer and Call Dropped like Busy (they copy those two outcomes’ current recontact days); Already Called waits {TEAM_DISPOSITIONS[2].rule.pauseWorkingDays} days.
              When the new rules are on, they follow the rules shown for each outcome below.
            </p>
            <AddTeamDispositionsForm hash={teamDispositionsHash(teamPlan)} count={teamPlan.toInsert.length} />
          </>
        )}
      </section>

      <section className={card}>
        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">The agreed starting values ({changed.length} rule{changed.length === 1 ? "" : "s"} differ)</h2>
        {changed.length === 0 ? (
          <p className="text-sm text-slate-600 dark:text-slate-300">Every rule already has the agreed values.</p>
        ) : (
          <>
            <p className="text-xs text-slate-600 dark:text-slate-300">Nothing is written until you press the button. A rule you have edited is shown here too, with its old and new value.</p>
            <div className="overflow-x-auto">
              <table className="min-w-full text-left text-sm text-slate-700 dark:text-slate-200">
                <tbody>
                  {changed.map((c) => (
                    <tr key={c.key} className="border-t border-slate-100 dark:border-slate-700/50 align-top">
                      <td className="py-2 pr-4 font-medium">{c.label}</td>
                      <td className="py-2 text-xs">
                        {Object.entries(c.changes).map(([field, v]) => (
                          <div key={field}>
                            {FIELD_LABELS[field] ?? field}: {show(v?.from)} → <strong>{show(v?.to)}</strong>
                          </div>
                        ))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ApplyDefaultsForm hash={defaultsHash(preview)} count={changed.length} />
          </>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Every outcome</h2>
        {rows.map((r) => (
          <div key={r.id} className={card}>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {r.label} <span className="font-normal text-slate-500 dark:text-slate-400">({r.key})</span>
            </h3>
            <RuleForm
              rule={{
                id: r.id, key: r.key, label: r.label, isFixedStop: r.isFixedStop, stopReasonLabel: r.stopReason ? STOP_REASON_LABELS[r.stopReason] : null,
                retryMode: r.retryMode, retryAfterMinutes: r.retryAfterMinutes, pauseWorkingDays: r.pauseWorkingDays, attemptsBeforeLongPause: r.attemptsBeforeLongPause,
                longPauseWorkingDays: r.longPauseWorkingDays, noteRequired: r.noteRequired, reasonRequired: r.reasonRequired, callbackRequired: r.callbackRequired,
                pausesWhatsapp: r.pausesWhatsapp, createsPendingSale: r.createsPendingSale, earnsCommission: r.earnsCommission,
              }}
            />
          </div>
        ))}
      </section>
    </div>
  );
}
