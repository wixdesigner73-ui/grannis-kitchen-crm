import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/dal";
import { getSettingViewsForRole } from "@/lib/settings/store";
import { SECTION_ORDER, SECTION_TITLES } from "@/lib/settings/registry";
import { BusinessSettingsForm } from "@/components/business-settings-form";
import { loadMedianReorderGap } from "@/lib/eligibility/load";

// The business numbers from the requirements (replacement limit, recent-order window,
// pending-sale days, ownership window, ...), plus the Owner's costs and the switches
// that turn the new behaviour on. The Owner and the Manager edit the ordinary ones;
// costs and switches are loaded and shown only to the Owner (the loader never returns
// them to anyone else), and the save action refuses them for everyone else.
export default async function BusinessSettingsPage() {
  const session = await requirePermission("settings.rules");
  const [rawViews, gap] = await Promise.all([getSettingViewsForRole(session.user.effectiveRole, prisma), loadMedianReorderGap(prisma)]);
  // next to "first reorder after": what repeat customers actually do, so the number can be chosen with evidence
  const views = rawViews.map((v) =>
    v.key === "FIRST_REORDER_DAYS"
      ? { ...v, description: `${v.description} ${gap.medianDays === null ? "There are not enough repeat purchases yet to show the store-wide median gap." : `For comparison, repeat customers store-wide reorder after a median of ${gap.medianDays} days (${gap.gaps.toLocaleString("en-US")} gaps between orders, ${gap.customers.toLocaleString("en-US")} customers).`}` }
      : v
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900 dark:text-slate-100">Business settings</h1>
        <p className="mt-1 max-w-2xl text-sm text-slate-600 dark:text-slate-300">
          The numbers the CRM works with. Every change is saved in the audit log with the old and the new value, and applies from
          now on. Disposition rules (pause times for each outcome) and the daily lead settings are on the Settings screen.
        </p>
      </div>

      {SECTION_ORDER.map((section) => {
        const fields = views.filter((v) => v.section === section);
        if (fields.length === 0) return null;
        return <BusinessSettingsForm key={section} section={section} title={SECTION_TITLES[section]} fields={fields} />;
      })}
    </div>
  );
}
