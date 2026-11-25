import Link from "next/link";
import { RunAssignmentButton, TopUpButton } from "@/components/assignment-controls";
import type { BannerData } from "@/lib/assign/db";

// Shown to the Owner and Manager when today's daily assignment has not run, or some active agents have no new numbers.
export function AssignmentBanner({ banner }: { banner: BannerData }) {
  return (
    <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-900/20 px-4 py-3">
      <div className="max-w-3xl text-sm text-amber-900 dark:text-amber-200">
        <p className="font-medium">{banner.text}</p>
        <p className="mt-0.5 text-xs">
          <Link href="/admin/assignments" className="underline">Daily Assignments</Link>
        </p>
      </div>
      {banner.kind === "NOT_RUN" ? (
        <RunAssignmentButton label="Run now" />
      ) : (
        <div className="flex flex-col items-end gap-1">
          {banner.agents.slice(0, 6).map((a) => (
            <span key={a.id} className="text-xs text-amber-900 dark:text-amber-200">{a.name}: <TopUpButton agentId={a.id} agentName={a.name} /></span>
          ))}
        </div>
      )}
    </div>
  );
}
