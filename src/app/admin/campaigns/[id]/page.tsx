import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getCampaignPerformance } from "@/lib/campaign-metrics";
import { AddCampaignMembersForm } from "@/components/campaign-forms";
import { requirePermission } from "@/lib/dal";

const PAGE_SIZE = 50;

function formatMoney(value: number) {
  return `Rs. ${value.toLocaleString("en-PK", { maximumFractionDigits: 0 })}`;
}

export default async function CampaignDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ page?: string }>;
}) {
  await requirePermission("legacyAdmin.area"); // Owner only until T4b
  const { id } = await params;
  const { page: pageParam } = await searchParams;
  const page = Math.max(1, Number(pageParam) || 1);

  const campaign = await prisma.campaign.findUnique({ where: { id } });
  if (!campaign) notFound();

  // Member lists can run into the tens of thousands for a broad segment
  // (e.g. "Lost" alone is 20k+ customers) — never fetch the full list.
  const [performance, memberCount, members, candidates] = await Promise.all([
    getCampaignPerformance(id, campaign.createdAt),
    prisma.campaignMember.count({ where: { campaignId: id } }),
    prisma.campaignMember.findMany({
      where: { campaignId: id },
      include: { customer: { include: { currentStatus: true } } },
      orderBy: { addedAt: "desc" },
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
    }),
    prisma.customer.findMany({
      where: { blacklisted: false, campaignMembers: { none: { campaignId: id } } },
      orderBy: { priorityScore: "desc" },
      take: 50,
      select: { id: true, name: true, phone: true, segment: true },
    }),
  ]);

  const totalPages = Math.max(1, Math.ceil(memberCount / PAGE_SIZE));

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900 dark:text-slate-100">{campaign.name}</h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
          {campaign.type ?? "Custom"} · created {campaign.createdAt.toLocaleDateString("en-GB")}
        </p>
        {campaign.description && <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">{campaign.description}</p>}
      </div>

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
        <StatCard label="Target" value={performance.target} />
        <StatCard label="Calls" value={performance.calls} />
        <StatCard label="Connected" value={performance.connected} />
        <StatCard label="Orders" value={performance.orders} />
        <StatCard label="Conversion" value={`${performance.conversionRate}%`} />
        <StatCard label="Revenue" value={formatMoney(performance.revenue)} />
      </div>

      <div>
        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Members ({memberCount})</h2>
        <div className="mt-3 overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 shadow-sm">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300">
              <tr>
                <th className="px-4 py-2 font-medium">Customer</th>
                <th className="px-4 py-2 font-medium">Segment</th>
                <th className="px-4 py-2 font-medium">Status</th>
                <th className="px-4 py-2 font-medium">Added</th>
              </tr>
            </thead>
            <tbody>
              {members.map((m) => (
                <tr key={m.id} className="border-b border-slate-100 dark:border-slate-800 last:border-0">
                  <td className="px-4 py-2 text-slate-900 dark:text-slate-100">{m.customer.name}</td>
                  <td className="px-4 py-2 text-slate-600 dark:text-slate-300">{m.customer.segment ?? "—"}</td>
                  <td className="px-4 py-2 text-slate-600 dark:text-slate-300">{m.customer.currentStatus.label}</td>
                  <td className="px-4 py-2 text-slate-600 dark:text-slate-300">{m.addedAt.toLocaleDateString("en-GB")}</td>
                </tr>
              ))}
              {members.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-4 py-8 text-center text-slate-600 dark:text-slate-300">
                    No members yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {totalPages > 1 && (
          <div className="mt-4 flex items-center justify-between text-sm text-slate-600 dark:text-slate-300">
            <span>
              Page {page} of {totalPages}
            </span>
            <div className="flex gap-2">
              {page > 1 && (
                <Link
                  href={`/admin/campaigns/${id}?page=${page - 1}`}
                  className="rounded-md border border-slate-300 px-3 py-1 hover:bg-slate-50 dark:border-slate-600 dark:hover:bg-slate-700"
                >
                  Previous
                </Link>
              )}
              {page < totalPages && (
                <Link
                  href={`/admin/campaigns/${id}?page=${page + 1}`}
                  className="rounded-md border border-slate-300 px-3 py-1 hover:bg-slate-50 dark:border-slate-600 dark:hover:bg-slate-700"
                >
                  Next
                </Link>
              )}
            </div>
          </div>
        )}
      </div>

      <div>
        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Add members</h2>
        <div className="mt-3">
          <AddCampaignMembersForm campaignId={id} candidates={candidates} />
        </div>
      </div>
    </div>
  );
}

function StatCard({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-4 shadow-sm">
      <p className="text-xs text-slate-600 dark:text-slate-300">{label}</p>
      <p className="mt-1 text-xl font-semibold text-slate-900 dark:text-slate-100">{value}</p>
    </div>
  );
}
