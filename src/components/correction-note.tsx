import { formatKarachi } from "@/lib/time";

// The marks shown wherever a call appears (T-CORRECT and T-TEAM): who corrected it and from what, and who recorded a sale.
export function CorrectionNote({
  correctedByName,
  originalLabel,
  correctedAt,
  note,
  recordedByName,
  voided,
}: {
  correctedByName?: string | null;
  originalLabel?: string | null;
  correctedAt?: Date | null;
  note?: string | null;
  recordedByName?: string | null;
  voided?: boolean;
}) {
  if (!correctedAt && !recordedByName && !voided) return null;
  return (
    <div className="mt-1 space-y-0.5 text-xs">
      {correctedAt && (
        <p className="text-amber-800 dark:text-amber-200">
          Corrected by {correctedByName ?? "a manager"} from {originalLabel ?? "another disposition"} · {formatKarachi(correctedAt)}
          {note ? ` · "${note}"` : ""}
        </p>
      )}
      {recordedByName && <p className="text-slate-600 dark:text-slate-300">Sale recorded by {recordedByName}</p>}
      {voided && <p className="text-red-700 dark:text-red-300">Order voided: not counted in revenue.</p>}
    </div>
  );
}
