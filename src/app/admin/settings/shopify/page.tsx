import { prisma } from "@/lib/prisma";
import { ConnectShopifyForm, SyncControls } from "@/components/shopify-controls";
import { requirePermission } from "@/lib/dal";

function formatDateTime(value: Date | null | undefined) {
  if (!value) return "—";
  return value.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
}

export default async function ShopifyIntegrationPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; connected?: string }>;
}) {
  await requirePermission("shopify.manage"); // Owner only
  const { error, connected } = await searchParams;
  const connection = await prisma.shopifyConnection.findFirst({
    include: { syncLogs: { orderBy: { startedAt: "desc" }, take: 10 } },
  });

  const lastSuccess = connection?.syncLogs.find((l) => l.status === "SUCCESS");

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900 dark:text-slate-100">Shopify Integration</h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
          Primary commerce data source (spec §11A). CSV import remains available as a backup path.
        </p>
      </div>

      {error && (
        <p className="rounded-lg border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950 p-3 text-sm text-red-700 dark:text-red-300">
          Connection failed: {decodeURIComponent(error)}
        </p>
      )}
      {connected && (
        <p className="rounded-lg border border-green-200 dark:border-green-800 bg-green-50 dark:bg-green-950 p-3 text-sm text-green-700 dark:text-green-300">
          Store connected successfully.
        </p>
      )}

      {!connection ? (
        <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-5 shadow-sm">
          <p className="text-sm text-slate-600 dark:text-slate-300">
            No store connected. Requires <code>SHOPIFY_API_KEY</code>, <code>SHOPIFY_API_SECRET</code> and{" "}
            <code>SHOPIFY_APP_URL</code> to be set (see <code>.env.example</code>) from your own Shopify Partner
            app before this will work.
          </p>
          <div className="mt-4">
            <ConnectShopifyForm />
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-5 shadow-sm">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm font-medium text-slate-900 dark:text-slate-100">{connection.shopDomain}</p>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                  Connected {formatDateTime(connection.connectedAt)} · Last successful sync:{" "}
                  {formatDateTime(lastSuccess?.finishedAt)}
                </p>
              </div>
              <SyncControls />
            </div>
          </div>

          <div>
            <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Sync history</h2>
            <div className="mt-3 overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 shadow-sm">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300">
                  <tr>
                    <th className="px-4 py-2 font-medium">Started</th>
                    <th className="px-4 py-2 font-medium">Type</th>
                    <th className="px-4 py-2 font-medium">Status</th>
                    <th className="px-4 py-2 font-medium">Records</th>
                    <th className="px-4 py-2 font-medium">Notes</th>
                  </tr>
                </thead>
                <tbody>
                  {connection.syncLogs.map((log) => (
                    <tr key={log.id} className="border-b border-slate-100 dark:border-slate-800 last:border-0">
                      <td className="px-4 py-2 text-slate-600 dark:text-slate-300">{formatDateTime(log.startedAt)}</td>
                      <td className="px-4 py-2 text-slate-600 dark:text-slate-300">{log.syncType}</td>
                      <td className="px-4 py-2 text-slate-600 dark:text-slate-300">{log.status}</td>
                      <td className="px-4 py-2 text-slate-600 dark:text-slate-300">{log.recordsProcessed}</td>
                      <td className="px-4 py-2 text-slate-600 dark:text-slate-300">{log.errorMessage ?? "—"}</td>
                    </tr>
                  ))}
                  {connection.syncLogs.length === 0 && (
                    <tr>
                      <td colSpan={5} className="px-4 py-8 text-center text-slate-600 dark:text-slate-300">
                        No syncs run yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
