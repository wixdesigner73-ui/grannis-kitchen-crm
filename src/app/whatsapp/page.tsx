import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/dal";
import { getSetting, isSwitchOn } from "@/lib/settings/store";
import { dbDateToDateKey, formatKarachi, todayDateKey } from "@/lib/time";
import { batchResults, loadOperatorCalendar } from "@/lib/whatsapp/db";
import { canMakeFileOn } from "@/lib/whatsapp/calendar-data";
import { GenerateButton } from "@/components/whatsapp-forms";

// The WhatsApp operator's dashboard: make today's file, open it, mark it as sent, and see what earlier files earned.
// Everything here works only while WHATSAPP_MODE is ON.
export const dynamic = "force-dynamic";

const STATUS_WORDS = { GENERATED: "Made, not sent yet", SENT: "Sent", CANCELLED: "Cancelled" } as const;

export default async function WhatsAppHomePage({ searchParams }: { searchParams: Promise<{ notice?: string }> }) {
  await requirePermission("whatsapp.dashboard");
  const card = "rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-4 shadow-sm space-y-3";

  if (!(await isSwitchOn("WHATSAPP_MODE", prisma))) {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-semibold text-slate-900 dark:text-slate-100">WhatsApp</h1>
        <p className="max-w-xl text-sm text-slate-600 dark:text-slate-300">
          The daily WhatsApp file is not switched on yet. The Owner turns it on in Settings when everything is ready. Nothing here changes until then.
        </p>
      </div>
    );
  }

  const query = await searchParams;
  const day = todayDateKey();
  const [calendar, today, recent, creditDays] = await Promise.all([
    loadOperatorCalendar(prisma),
    prisma.whatsappBatch.findUnique({ where: { activeKey: day } }),
    prisma.whatsappBatch.findMany({ orderBy: [{ forDate: "desc" }, { generatedAt: "desc" }], take: 14 }),
    getSetting("WHATSAPP_CREDIT_DAYS", prisma),
  ]);
  const can = canMakeFileOn(day, calendar);
  const sent = recent.filter((b) => b.status === "SENT" && b.sentAt);
  const results = new Map(await Promise.all(sent.map(async (b) => [b.id, await batchResults(prisma, { id: b.id, sentAt: b.sentAt! }, creditDays as number)] as const)));

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold text-slate-900 dark:text-slate-100">WhatsApp</h1>
      {query.notice === "cancelled" && (
        <p role="status" className="rounded-lg border border-green-300 dark:border-green-700 bg-green-50 dark:bg-green-900/20 px-4 py-2 text-sm text-green-900 dark:text-green-200">
          The file was cancelled. You can make today&apos;s file again.
        </p>
      )}

      <section className={card} aria-label="Today's file">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Today, {day}</h2>
        {today ? (
          <div className="space-y-1 text-sm text-slate-700 dark:text-slate-200">
            <p>
              {STATUS_WORDS[today.status]}: {today.messageCount} customers to message
              {today.controlCount > 0 ? `, ${today.controlCount} held back as the never-messaged control group` : ""}.
            </p>
            <Link href={`/whatsapp/batches/${today.id}`} className="font-medium underline">
              Open today&apos;s file
            </Link>
          </div>
        ) : can.ok ? (
          <div className="space-y-2">
            <p className="text-sm text-slate-600 dark:text-slate-300">No file has been made today. The customers who are due are picked, the most overdue first.</p>
            <GenerateButton />
          </div>
        ) : (
          <p className="text-sm text-slate-700 dark:text-slate-200">{can.reason}</p>
        )}
      </section>

      <section className={card} aria-label="Earlier files">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Earlier files and what they earned</h2>
        {recent.length === 0 ? (
          <p className="text-sm text-slate-600 dark:text-slate-300">No files yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead>
                <tr className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-1 pr-4">Day</th>
                  <th className="py-1 pr-4">Status</th>
                  <th className="py-1 pr-4">Messaged</th>
                  <th className="py-1 pr-4">Sent at</th>
                  <th className="py-1 pr-4">Orders credited ({creditDays as number} days)</th>
                  <th className="py-1 pr-4">Conversion</th>
                  <th className="py-1 pr-4">Control</th>
                </tr>
              </thead>
              <tbody className="text-sm text-slate-700 dark:text-slate-200">
                {recent.map((b) => {
                  const r = results.get(b.id);
                  return (
                    <tr key={b.id} className="border-t border-slate-100 dark:border-slate-700">
                      <td className="py-2 pr-4">
                        <Link href={`/whatsapp/batches/${b.id}`} className="underline">
                          {dbDateToDateKey(b.forDate)}
                        </Link>
                      </td>
                      <td className="py-2 pr-4">{STATUS_WORDS[b.status]}</td>
                      <td className="py-2 pr-4">{b.status === "SENT" ? b.sentCount : b.status === "GENERATED" ? b.messageCount : "—"}</td>
                      <td className="py-2 pr-4">{b.sentAt ? formatKarachi(b.sentAt) : "—"}</td>
                      <td className="py-2 pr-4">{r ? `${r.creditedOrders} orders, ${Math.round(r.revenue).toLocaleString("en-PK")} PKR` : "—"}</td>
                      <td className="py-2 pr-4">{r?.conversionPct != null ? `${r.conversionPct}%` : "—"}</td>
                      <td className="py-2 pr-4">{r?.control.conversionPct != null ? `${r.control.conversionPct}%` : "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Credit: an order from the same phone within {creditDays as number} days after the file was marked as sent. Orders recorded as an agent&apos;s call sale are not counted here.
        </p>
      </section>
    </div>
  );
}
