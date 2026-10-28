import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/dal";
import { can } from "@/lib/permissions";
import { DEFAULT_SCHEDULES } from "@/lib/calendar";
import { getSetting, getSettings, isSwitchOn } from "@/lib/settings/store";
import { dbDateToDateKey, todayDateKey } from "@/lib/time";
import { minutesToTime } from "@/lib/whatsapp/calendar-data";
import { validateLayout, DEFAULT_LAYOUT } from "@/lib/whatsapp/layout";
import { ClosureForm, LayoutEditor, RemoveClosureForm, WeeklyHoursForm } from "@/components/whatsapp-setup-forms";

// Setup for the daily WhatsApp file: the columns of the file, the operator's working days and hours, holidays and leave,
// and the regular-customer lists that are never messaged. All of it works while the WhatsApp switch is still OFF, so the
// lists can be uploaded before the Owner turns the module on.
export const dynamic = "force-dynamic";

const KIND_WORDS = { HOLIDAY: "Holiday", LEAVE: "Leave", DAY_OFF: "Day off", SHORT_SHIFT: "Shorter day" } as const;

export default async function WhatsAppSetupPage() {
  const session = await requirePermission("calendar.edit");
  const role = session.user.effectiveRole;
  const [on, rows, closures, layoutSetting, settings, excluded] = await Promise.all([
    isSwitchOn("WHATSAPP_MODE", prisma),
    prisma.dutySchedule.findMany({ where: { scope: "WHATSAPP" } }),
    prisma.calendarClosure.findMany({ where: { scope: "WHATSAPP", date: { gte: new Date(`${todayDateKey()}T00:00:00Z`) } }, orderBy: { date: "asc" }, take: 100 }),
    getSetting("WHATSAPP_FILE_LAYOUT", prisma),
    getSettings(["WHATSAPP_CONTROL_PCT", "WHATSAPP_CREDIT_DAYS", "WHATSAPP_DAILY_MAX", "WHATSAPP_MIN_GAP_DAYS"], prisma),
    prisma.whatsappExclusion.count({ where: { removedAt: null } }),
  ]);
  const layout = validateLayout(layoutSetting);
  const days = DEFAULT_SCHEDULES.WHATSAPP.map((fallback) => {
    const row = rows.find((r) => r.weekday === fallback.weekday) ?? fallback;
    return { isWorking: row.isWorking, start: minutesToTime(row.isWorking ? row.startMinute : fallback.startMinute), end: minutesToTime(row.isWorking ? row.endMinute : fallback.endMinute) };
  });
  const card = "rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-4 shadow-sm space-y-3";
  const h2 = "text-sm font-semibold text-slate-900 dark:text-slate-100";
  const p = "text-sm text-slate-600 dark:text-slate-300";

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900 dark:text-slate-100">WhatsApp setup</h1>
        <p className={`mt-1 max-w-3xl ${p}`}>
          The daily WhatsApp file is {on ? "ON" : "OFF"}. {on ? "The operator can make the file." : "The Owner turns it on in Settings once the lists are uploaded and the file layout is right."}
        </p>
      </div>

      <section className={card} aria-label="Numbers">
        <h2 className={h2}>The numbers</h2>
        <p className={p}>
          At most {settings.WHATSAPP_DAILY_MAX as number} customers a day; {settings.WHATSAPP_CONTROL_PCT as number}% are never messaged (control group); nobody is messaged again within {settings.WHATSAPP_MIN_GAP_DAYS as number} days; an order within{" "}
          {settings.WHATSAPP_CREDIT_DAYS as number} days of sending is credited to WhatsApp. Change them in{" "}
          <Link href="/admin/business-settings" className="underline">
            Business settings
          </Link>{" "}
          (WhatsApp daily file).
        </p>
      </section>

      <section className={card} aria-label="Regular customers">
        <h2 className={h2}>Agents&apos; regular customers</h2>
        <p className={p}>
          {excluded} customers are on a regular-customer list and are never messaged on WhatsApp (agents can still call them).{" "}
          <Link href="/admin/whatsapp/exclusions" className="underline">
            Upload or review the lists
          </Link>
        </p>
      </section>

      {can(role, "settings.rules") && (
        <section className={card} aria-label="File layout">
          <h2 className={h2}>Columns of the daily file</h2>
          <p className={p}>Choose the columns the WhatsApp tool needs. Files already made keep the layout they were made with.</p>
          <LayoutEditor initial={layout.ok ? layout.value : DEFAULT_LAYOUT} />
        </section>
      )}

      <section className={card} aria-label="Working days">
        <h2 className={h2}>The operator&apos;s working days and hours</h2>
        <p className={p}>The file is made only on working days. Sunday is included unless you untick it. A day off or a holiday means the customers roll to the next working day.</p>
        <WeeklyHoursForm days={days} />
      </section>

      <section className={card} aria-label="Holidays and leave">
        <h2 className={h2}>Holidays, leave and days off</h2>
        <ClosureForm />
        {closures.length > 0 ? (
          <ul className="space-y-2 text-sm text-slate-700 dark:text-slate-200">
            {closures.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-3">
                <span>
                  {dbDateToDateKey(c.date)}: {KIND_WORDS[c.kind]}
                  {c.startMinute !== null && c.endMinute !== null ? ` (${minutesToTime(c.startMinute)} to ${minutesToTime(c.endMinute)})` : ""}
                  {c.label ? `, ${c.label}` : ""}
                </span>
                <RemoveClosureForm id={c.id} />
              </li>
            ))}
          </ul>
        ) : (
          <p className={p}>Nothing coming up.</p>
        )}
      </section>
    </div>
  );
}
