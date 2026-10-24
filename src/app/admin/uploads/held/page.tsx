import { notFound } from "next/navigation";
import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/dal";
import { isSwitchOn } from "@/lib/settings/store";
import { normaliseUsername } from "@/lib/ledger/classify-order";
import { formatKarachi } from "@/lib/time";
import { IgnoreForm, PhoneFixForm, RoleForm, StatusWordForm } from "@/components/etaps-held-forms";

// What is still waiting for a person after the uploads: names whose role is not known, status words the CRM does not
// know, phone numbers that cannot be used. Owner and Manager; only while the ledger switch is ON. Every action on
// this page is checked again on the server (src/lib/actions/etaps-held.ts).
const money = (n: unknown) => (typeof n === "number" ? `Rs ${Math.round(n).toLocaleString("en-US")}` : "");
type Payload = { customerName?: string | null; total?: number; orderDate?: string; createdBy?: string | null; statusRaw?: string | null };
const payloadOf = (p: unknown): Payload => (p && typeof p === "object" ? (p as Payload) : {});

type Notice = { notice?: string; name?: string; created?: string; still?: string; word?: string; state?: string; updated?: string; invoice?: string };
const whole = (v: string | undefined) => (v !== undefined && /^\d{1,6}$/.test(v) ? Number(v) : 0);
const short = (v: string | undefined) => (v ?? "").slice(0, 80);

// What just happened, in words. Only fixed sentences with a few escaped values; nothing from the link is trusted
// beyond being shown as plain text.
function noticeText(n: Notice): string | null {
  switch (n.notice) {
    case "role":
      return `${short(n.name)} saved. ${whole(n.created)} held order${whole(n.created) === 1 ? " was" : "s were"} created from it${whole(n.still) > 0 ? `; ${whole(n.still)} still wait for other names` : ""}.`;
    case "word":
      return `“${short(n.word)}” now means ${short(n.state).toLowerCase()}. ${whole(n.updated)} order${whole(n.updated) === 1 ? "" : "s"} updated.`;
    case "phone":
      return `Order ${short(n.invoice)} was created with the corrected phone number.`;
    case "exists":
      return `Order ${short(n.invoice)} is already in the CRM; the held row is closed.`;
    case "ignored":
      return `Row ${short(n.invoice)} closed. No order was created.`;
    default:
      return null;
  }
}

export default async function HeldRowsPage({ searchParams }: { searchParams: Promise<Notice> }) {
  await requirePermission("etapsUsers.map");
  if (!(await isSwitchOn("LEDGER_MODE", prisma))) notFound();
  const notice = noticeText(await searchParams);

  const [users, heldUnknown, unknownWords, mappedWords, heldPhones, heldClash] = await Promise.all([
    prisma.etapsUser.findMany({ orderBy: [{ etapsRole: "asc" }, { firstSeenAt: "desc" }] }),
    prisma.heldOrderRow.findMany({ where: { resolvedAt: null, reason: { startsWith: "UNKNOWN_SOURCE" } }, select: { createdByUsername: true } }),
    prisma.$queryRaw<{ word: string; orders: bigint }[]>`
      SELECT lower(regexp_replace(btrim("statusRaw"), '[[:space:]]+', ' ', 'g')) AS word, count(*) AS orders
      FROM "Order" WHERE "invoiceNo" IS NOT NULL AND "state" = 'UNMAPPED' AND "statusRaw" IS NOT NULL AND btrim("statusRaw") <> ''
      GROUP BY 1 ORDER BY 2 DESC LIMIT 100`,
    prisma.orderStatusMap.findMany({ orderBy: { rawValue: "asc" } }),
    prisma.heldOrderRow.findMany({ where: { resolvedAt: null, reason: { startsWith: "INVALID_PHONE" } }, orderBy: { createdAt: "asc" }, take: 100 }),
    prisma.heldOrderRow.findMany({ where: { resolvedAt: null, reason: { startsWith: "PHONE_CLASH" } }, orderBy: { createdAt: "asc" }, take: 100 }),
  ]);

  const waiting = new Map<string, number>();
  for (const h of heldUnknown) {
    const key = normaliseUsername(h.createdByUsername);
    waiting.set(key, (waiting.get(key) ?? 0) + 1);
  }
  const unassigned = users.filter((u) => u.etapsRole === null);
  const assigned = users.filter((u) => u.etapsRole !== null);
  const card = "rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-4 shadow-sm space-y-3";
  const th = "py-1 pr-4 text-xs font-medium text-slate-500 dark:text-slate-400";
  const td = "py-2 pr-4 align-top text-sm text-slate-700 dark:text-slate-200";

  return (
    <div className="space-y-6">
      <div>
        <Link href="/admin/uploads" className="text-sm text-slate-600 dark:text-slate-300 underline">
          ← Etaps uploads
        </Link>
        <h1 className="mt-2 text-2xl font-semibold text-slate-900 dark:text-slate-100">Held orders, names and status words</h1>
        <p className="mt-1 max-w-3xl text-sm text-slate-600 dark:text-slate-300">
          Orders from the reports that need a decision. Nothing here is guessed: an order stays held until you say who created it or fix its phone number. Every change is recorded.
        </p>
      </div>

      {notice && (
        <p role="status" className="rounded-lg border border-green-300 dark:border-green-700 bg-green-50 dark:bg-green-900/20 px-4 py-2 text-sm text-green-900 dark:text-green-200">
          {notice}
        </p>
      )}

      <section className={card}>
        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Who created these orders? ({unassigned.length} not assigned yet)</h2>
        <p className="text-xs text-slate-600 dark:text-slate-300">
          Saving a role checks that name’s held orders again straight away. Orders already saved keep the channel they were saved with.
        </p>
        {unassigned.length === 0 ? (
          <p className="text-sm text-slate-600 dark:text-slate-300">Every name is assigned.</p>
        ) : (
          <table className="min-w-full text-left">
            <thead>
              <tr>
                <th className={th}>Name in etaps</th>
                <th className={th}>First seen</th>
                <th className={th}>Held orders</th>
                <th className={th}>Role</th>
              </tr>
            </thead>
            <tbody>
              {unassigned.map((u) => (
                <tr key={u.username} className="border-t border-slate-100 dark:border-slate-700/50">
                  <td className={td}>{u.displayName}</td>
                  <td className={td}>{formatKarachi(u.firstSeenAt).slice(0, 10)}</td>
                  <td className={td}>{waiting.get(normaliseUsername(u.username)) ?? 0}</td>
                  <td className={td}>
                    <RoleForm username={u.username} current={null} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {assigned.length > 0 && (
          <details>
            <summary className="cursor-pointer text-sm text-slate-700 dark:text-slate-200">Names already assigned ({assigned.length})</summary>
            <table className="mt-2 min-w-full text-left">
              <tbody>
                {assigned.map((u) => (
                  <tr key={u.username} className="border-t border-slate-100 dark:border-slate-700/50">
                    <td className={td}>{u.displayName}</td>
                    <td className={td}>
                      <RoleForm username={u.username} current={u.etapsRole} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        )}
      </section>

      <section className={card}>
        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Status words the CRM does not know ({unknownWords.length})</h2>
        <p className="text-xs text-slate-600 dark:text-slate-300">Orders with these words are saved as “unknown status” and never guessed. Saving a meaning updates those orders and their customers’ totals.</p>
        {unknownWords.length === 0 ? (
          <p className="text-sm text-slate-600 dark:text-slate-300">No unknown status words.</p>
        ) : (
          <table className="min-w-full text-left">
            <thead>
              <tr>
                <th className={th}>Word</th>
                <th className={th}>Orders</th>
                <th className={th}>Meaning</th>
              </tr>
            </thead>
            <tbody>
              {unknownWords.map((w) => (
                <tr key={w.word} className="border-t border-slate-100 dark:border-slate-700/50">
                  <td className={td}>“{w.word}”</td>
                  <td className={td}>{Number(w.orders)}</td>
                  <td className={td}>
                    <StatusWordForm word={w.word} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <details>
          <summary className="cursor-pointer text-sm text-slate-700 dark:text-slate-200">Words already known ({mappedWords.length})</summary>
          <p className="mt-2 text-sm text-slate-700 dark:text-slate-200">{mappedWords.map((m) => `${m.rawValue} = ${m.state.toLowerCase()}`).join(" · ")}</p>
        </details>
      </section>

      <section className={card}>
        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Phone numbers that cannot be used ({heldPhones.length})</h2>
        <p className="text-xs text-slate-600 dark:text-slate-300">Type the correct number to create the order, or ignore the row with a reason. The number must be a Pakistani mobile number.</p>
        {heldPhones.length === 0 ? (
          <p className="text-sm text-slate-600 dark:text-slate-300">Nothing to fix.</p>
        ) : (
          <table className="min-w-full text-left">
            <thead>
              <tr>
                <th className={th}>Invoice</th>
                <th className={th}>Customer</th>
                <th className={th}>Ordered</th>
                <th className={th}>Total</th>
                <th className={th}>Problem</th>
                <th className={th}>Fix</th>
                <th className={th}>Or</th>
              </tr>
            </thead>
            <tbody>
              {heldPhones.map((h) => {
                const p = payloadOf(h.payload);
                return (
                  <tr key={h.id} className="border-t border-slate-100 dark:border-slate-700/50">
                    <td className={td}>{h.invoiceNo}</td>
                    <td className={td}>{p.customerName ?? ""}</td>
                    <td className={td}>{p.orderDate ? formatKarachi(new Date(p.orderDate)).slice(0, 10) : ""}</td>
                    <td className={td}>{money(p.total)}</td>
                    <td className={td}>{h.reason.replace(/^INVALID_PHONE: invalid phone: /, "")} ({h.phoneRaw ?? "empty"})</td>
                    <td className={td}>
                      <PhoneFixForm id={h.id} defaultPhone="" />
                    </td>
                    <td className={td}>
                      <IgnoreForm id={h.id} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>

      {heldClash.length > 0 && (
        <section className={card}>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Phone numbers that clash with another customer ({heldClash.length})</h2>
          <p className="text-xs text-slate-600 dark:text-slate-300">These need a person to decide. They can be ignored with a reason, or fixed on the customer’s own page.</p>
          <table className="min-w-full text-left">
            <tbody>
              {heldClash.map((h) => {
                const p = payloadOf(h.payload);
                return (
                  <tr key={h.id} className="border-t border-slate-100 dark:border-slate-700/50">
                    <td className={td}>{h.invoiceNo}</td>
                    <td className={td}>{p.customerName ?? ""}</td>
                    <td className={td}>{h.phoneRaw}</td>
                    <td className={td}>
                      <IgnoreForm id={h.id} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}
