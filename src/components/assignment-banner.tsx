import Link from "next/link";
import { RunAssignmentButton, TopUpButton } from "@/components/assignment-controls";
import type { BannerData } from "@/lib/assign/db";

// Shown to the Owner and Manager when today's daily assignment has not run, or some active agents have no new numbers.
export function AssignmentBanner({ banner }: { banner: BannerData }) {
  const red = banner.tone === "red"; // T-SCHEDULE: the automatic run failed or did not happen
  const box = red
    ? "border-red-300 dark:border-red-700 bg-red-50 dark:bg-red-900/20"
    : "border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-900/20";
  const ink = red ? "text-red-900 dark:text-red-200" : "text-amber-900 dark:text-amber-200";
  return (
    <div role="alert" className={`flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-3 ${box}`}>
      <div className={`max-w-3xl text-sm ${ink}`}>
        <p className="font-medium">{banner.text}</p>
        {banner.details && (
          <details className="mt-1 text-xs">
            <summary className="cursor-pointer underline">Details</summary>
            <p className="mt-1 max-w-2xl break-words">{banner.details}</p>
          </details>
        )}
        <p className="mt-0.5 text-xs">
          <Link href="/admin/assignments" className="underline">Daily Assignments</Link>
        </p>
      </div>
      {banner.kind === "NOT_RUN" || banner.kind === "FAILED" ? (
        <RunAssignmentButton label="Run now" />
      ) : (
        <div className="flex flex-col items-end gap-1">
          {banner.agents.slice(0, 6).map((a) => (
            <span key={a.id} className={`text-xs ${ink}`}>{a.name}: <TopUpButton agentId={a.id} agentName={a.name} /></span>
          ))}
        </div>
      )}
    </div>
  );
}
