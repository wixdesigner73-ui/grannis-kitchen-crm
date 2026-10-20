import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { DEFAULT_SEGMENT_THRESHOLDS, type SegmentThresholds } from "@/lib/scoring";
import { StatusRuleRow, DailyLeadTargetForm, SegmentThresholdsForm, RecalculateScoresButton } from "@/components/settings-forms";
import { requirePermission } from "@/lib/dal";

export default async function SettingsPage() {
  await requirePermission("legacyAdmin.area"); // Owner only until T4b
  const [statusRules, dailyLeadTarget, segmentThresholdsSetting] = await Promise.all([
    prisma.statusRule.findMany({ orderBy: { sortOrder: "asc" } }),
    prisma.setting.findUnique({ where: { key: "DAILY_LEAD_TARGET_PER_AGENT" } }),
    prisma.setting.findUnique({ where: { key: "SEGMENT_THRESHOLDS" } }),
  ]);

  const thresholds: SegmentThresholds = {
    ...DEFAULT_SEGMENT_THRESHOLDS,
    ...((segmentThresholdsSetting?.value as Partial<SegmentThresholds>) ?? {}),
  };

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900 dark:text-slate-100">Settings</h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
          Business rules configurable without a code change (spec §3, §5, §8).
        </p>
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-5 shadow-sm">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Integrations</h2>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">Connect Shopify or import customers from CSV.</p>
          </div>
          <div className="flex gap-2">
            <Link href="/admin/settings/shopify" className="rounded-md border border-slate-300 dark:border-slate-600 px-3 py-1.5 text-sm hover:bg-slate-50 dark:hover:bg-slate-700">
              Shopify
            </Link>
            <Link href="/admin/customers/import" className="rounded-md border border-slate-300 dark:border-slate-600 px-3 py-1.5 text-sm hover:bg-slate-50 dark:hover:bg-slate-700">
              CSV Import
            </Link>
          </div>
        </div>
      </div>

      <div>
        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Daily lead target per agent</h2>
        <div className="mt-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-5 shadow-sm">
          <DailyLeadTargetForm value={Number(dailyLeadTarget?.value ?? 130)} />
        </div>
      </div>

      <div>
        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Call statuses &amp; recontact rules</h2>
        <div className="mt-3 overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 shadow-sm">
          <div className="grid grid-cols-[1.5fr_1fr_1fr_1fr_1.5fr] gap-2 border-b border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-4 py-2 text-sm text-slate-600 dark:text-slate-300">
            <span className="font-medium">Status</span>
            <span className="font-medium">Recontact (days)</span>
            <span className="font-medium">Calling eligible</span>
            <span className="font-medium">Blacklist</span>
            <span />
          </div>
          <div className="text-sm">
            {statusRules.map((rule) => (
              <StatusRuleRow
                key={rule.key}
                statusKey={rule.key}
                label={rule.label}
                recontactDays={rule.recontactDays}
                isCallingEligible={rule.isCallingEligible}
                isBlacklist={rule.isBlacklist}
              />
            ))}
          </div>
        </div>
      </div>

      <div>
        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Segmentation thresholds</h2>
        <div className="mt-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-5 shadow-sm">
          <SegmentThresholdsForm thresholds={thresholds} />
        </div>
      </div>

      <div>
        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Recompute scores</h2>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
          Segment and priority score update automatically after each call/order. Use this after
          changing thresholds above, or to refresh recency-based scores for the whole book.
        </p>
        <div className="mt-3">
          <RecalculateScoresButton />
        </div>
      </div>
    </div>
  );
}
