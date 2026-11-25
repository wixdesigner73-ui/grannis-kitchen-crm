import { prisma } from "@/lib/prisma";
import { hasPermission } from "@/lib/dal";
import { writeAudit } from "@/lib/audit";
import { csvRow, recordForExport, RECORD_STATUSES, type RecordStatus } from "@/lib/assign/record-db";
import { isValidDateKey, todayDateKey } from "@/lib/time";
import { isValidId } from "@/lib/validation";

// The assigned-numbers record as a CSV (same filters as the screen). Owner and Manager only; every download is written to the
// audit log with who, the filters and the number of rows. The file holds customers' phone numbers.
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  const session = await hasPermission("assignments.export");
  if (!session) return new Response("Not allowed.", { status: 403, headers: { "Cache-Control": "no-store" } });
  const q = new URL(request.url).searchParams;
  const agent = q.get("agent") ?? "";
  const from = q.get("from") ?? "";
  const to = q.get("to") ?? "";
  const status = (RECORD_STATUSES as readonly string[]).includes(q.get("status") ?? "") ? (q.get("status") as RecordStatus) : "all";
  const filters = { agentId: isValidId(agent) ? agent : undefined, from: isValidDateKey(from) ? from : undefined, to: isValidDateKey(to) ? to : undefined, status, q: (q.get("q") ?? "").slice(0, 60) };

  const today = todayDateKey();
  const { total, lines } = await recordForExport(prisma, filters, today);
  await writeAudit(prisma, { actorId: session.user.id, action: "ASSIGNMENT_RECORD_EXPORTED", targetType: "DailyAssignment", metadata: { filters, rows: lines.length, matching: total } });

  const body = [
    csvRow(["Date", "Phone", "Customer", "Agent", "How assigned", "Days carried", "Status", "Assigned by", "Moved from", "Override reason", "Ended at", "Called at"]),
    ...lines.map((l) => csvRow([l.assignDate, l.phone, l.customerName, l.agent, l.how, l.carriedDays, l.status, l.assignedBy, l.movedFrom, l.override, l.endedAt, l.completedAt])),
  ].join("\r\n");
  return new Response("\uFEFF" + body + "\r\n", {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="assigned-numbers-${today}.csv"`, "Cache-Control": "no-store" },
  });
}
