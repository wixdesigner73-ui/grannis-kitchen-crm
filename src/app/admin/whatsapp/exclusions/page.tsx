import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/dal";
import { formatKarachi } from "@/lib/time";
import { ExclusionUploader, RemoveExclusionForm, UndoUploadForm } from "@/components/whatsapp-setup-forms";

// The stopgap until customer ownership (T12): upload an agent's regular-customer phone list and those customers are never
// messaged on WhatsApp. Preview first, undo a whole upload, or take single customers off with a note. All audit-logged.
export const dynamic = "force-dynamic";

export default async function WhatsAppExclusionsPage({ searchParams }: { searchParams: Promise<{ notice?: string; n?: string }> }) {
  await requirePermission("whatsapp.exclusions");
  const query = await searchParams;
  const released = Math.max(0, Math.min(Number.parseInt(query.n ?? "0", 10) || 0, 1_000_000));
  const notice = query.notice === "undone" ? `Undone: ${released} customers can be messaged again.` : query.notice === "removed" ? "Taken off the list. They can be messaged again." : null;
  const [uploads, entries, total] = await Promise.all([
    prisma.whatsappExclusionUpload.findMany({ orderBy: { uploadedAt: "desc" }, take: 50 }),
    prisma.whatsappExclusion.findMany({ where: { removedAt: null }, orderBy: { addedAt: "desc" }, take: 100, include: { customer: { select: { name: true, phone: true } } } }),
    prisma.whatsappExclusion.count({ where: { removedAt: null } }),
  ]);
  const people = await prisma.user.findMany({ where: { id: { in: [...new Set(uploads.map((u) => u.uploadedById))] } }, select: { id: true, name: true } });
  const nameOf = new Map(people.map((u) => [u.id, u.name]));
  const card = "rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-4 shadow-sm space-y-3";
  const th = "py-1 pr-4 text-xs font-medium text-slate-500 dark:text-slate-400";
  const td = "py-2 pr-4 align-top text-sm text-slate-700 dark:text-slate-200";

  return (
    <div className="space-y-6">
      <div>
        <Link href="/admin/whatsapp" className="text-sm text-slate-600 dark:text-slate-300 underline">
          ← WhatsApp setup
        </Link>
        <h1 className="mt-1 text-2xl font-semibold text-slate-900 dark:text-slate-100">Agents&apos; regular customers</h1>
        <p className="mt-1 max-w-3xl text-sm text-slate-600 dark:text-slate-300">
          Customers on these lists are never sent WhatsApp messages, so an agent&apos;s regular customers are not messaged behind their back. {total} customers are on a list now. This is temporary until each customer has an owner in the CRM.
        </p>
      </div>

      {notice && (
        <p role="status" className="rounded-lg border border-green-300 dark:border-green-700 bg-green-50 dark:bg-green-900/20 px-4 py-2 text-sm text-green-900 dark:text-green-200">
          {notice}
        </p>
      )}

      <section className={card} aria-label="Upload">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Upload a list</h2>
        <ExclusionUploader />
      </section>

      <section className={card} aria-label="Uploads">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Uploads</h2>
        {uploads.length === 0 ? (
          <p className="text-sm text-slate-600 dark:text-slate-300">No lists uploaded yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead>
                <tr>
                  <th className={th}>List</th>
                  <th className={th}>File</th>
                  <th className={th}>Uploaded</th>
                  <th className={th}>Rows</th>
                  <th className={th}>Added</th>
                  <th className={th}>Not a customer</th>
                  <th className={th}>Not usable</th>
                  <th className={th}></th>
                </tr>
              </thead>
              <tbody>
                {uploads.map((u) => (
                  <tr key={u.id} className="border-t border-slate-100 dark:border-slate-700">
                    <td className={td}>{u.label}</td>
                    <td className={td}>{u.filename}</td>
                    <td className={td}>
                      {formatKarachi(u.uploadedAt)} by {nameOf.get(u.uploadedById) ?? "someone"}
                    </td>
                    <td className={td}>{u.rowCount}</td>
                    <td className={td}>{u.addedCount}</td>
                    <td className={td}>{u.unmatchedCount}</td>
                    <td className={td}>{u.invalidCount}</td>
                    <td className={td}>{u.undoneAt ? `Undone ${formatKarachi(u.undoneAt)}` : <UndoUploadForm uploadId={u.id} />}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className={card} aria-label="Customers on the lists">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Customers on the lists (latest {entries.length} of {total})
        </h2>
        {entries.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead>
                <tr>
                  <th className={th}>Customer</th>
                  <th className={th}>Phone</th>
                  <th className={th}>List</th>
                  <th className={th}>Take off</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((e) => (
                  <tr key={e.id} className="border-t border-slate-100 dark:border-slate-700">
                    <td className={td}>{e.customer.name}</td>
                    <td className={td}>{e.customer.phone}</td>
                    <td className={td}>{e.label}</td>
                    <td className={td}>
                      <RemoveExclusionForm id={e.id} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
