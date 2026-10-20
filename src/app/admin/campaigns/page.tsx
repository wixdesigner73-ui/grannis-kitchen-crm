import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { getCampaignPerformance } from "@/lib/campaign-metrics";
import { CreateCampaignForm } from "@/components/campaign-forms";
import { requirePermission } from "@/lib/dal";

function formatMoney(value: number) {
  return `Rs. ${value.toLocaleString("en-PK", { maximumFractionDigits: 0 })}`;
}

export default async function CampaignsPage() {
  await requirePermission("legacyAdmin.area"); // Owner only until T4b
  const campaigns = await prisma.campaign.findMany({ orderBy: { createdAt: "desc" } });
  // Sequential — each getCampaignPerformance call fans out several queries,
  // and the local dev database enforces connection_limit=10.
  const performance: Awaited<ReturnType<typeof getCampaignPerformance>>[] = [];
  for (const c of campaigns) {
    performance.push(await getCampaignPerformance(c.id, c.createdAt));
  }

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900 dark:text-slate-100">Campaigns</h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">Targeted calling/marketing campaigns and their attributed revenue.</p>
      </div>

      <div className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 shadow-sm">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300">
            <tr>
              <th className="px-4 py-2 font-medium">Campaign</th>
              <th className="px-4 py-2 font-medium">Type</th>
              <th className="px-4 py-2 font-medium">Target</th>
              <th className="px-4 py-2 font-medium">Calls</th>
              <th className="px-4 py-2 font-medium">Connected</th>
              <th className="px-4 py-2 font-medium">Orders</th>
              <th className="px-4 py-2 font-medium">Conversion</th>
              <th className="px-4 py-2 font-medium">Revenue</th>
            </tr>
          </thead>
          <tbody>
            {campaigns.map((c, i) => (
              <tr key={c.id} className="border-b border-slate-100 dark:border-slate-800 last:border-0 hover:bg-slate-50 dark:hover:bg-slate-700">
                <td className="px-4 py-2">
                  <Link href={`/admin/campaigns/${c.id}`} className="font-medium text-slate-900 dark:text-slate-100 hover:underline">
                    {c.name}
                  </Link>
                </td>
                <td className="px-4 py-2 text-slate-600 dark:text-slate-300">{c.type ?? "—"}</td>
                <td className="px-4 py-2 text-slate-600 dark:text-slate-300">{performance[i].target}</td>
                <td className="px-4 py-2 text-slate-600 dark:text-slate-300">{performance[i].calls}</td>
                <td className="px-4 py-2 text-slate-600 dark:text-slate-300">{performance[i].connected}</td>
                <td className="px-4 py-2 text-slate-600 dark:text-slate-300">{performance[i].orders}</td>
                <td className="px-4 py-2 text-slate-600 dark:text-slate-300">{performance[i].conversionRate}%</td>
                <td className="px-4 py-2 text-slate-600 dark:text-slate-300">{formatMoney(performance[i].revenue)}</td>
              </tr>
            ))}
            {campaigns.length === 0 && (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-slate-600 dark:text-slate-300">
                  No campaigns yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div>
        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">New campaign</h2>
        <div className="mt-3">
          <CreateCampaignForm />
        </div>
      </div>
    </div>
  );
}
