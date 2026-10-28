import { prisma } from "@/lib/prisma";
import { hasPermission } from "@/lib/dal";
import { writeAudit } from "@/lib/audit";
import { isStopReason, stopListCsv, type StopListRow } from "@/lib/rules/stop-list";
import { isSwitchOn } from "@/lib/settings/store";
import { todayDateKey } from "@/lib/time";

// Downloads the ACTIVE Stop list as a CSV (all reasons, or one with ?reason=). Owner and Manager only, only while
// RULES_MODE is ON. Every download is written to the audit log with who, the filter and the number of rows.
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  const session = await hasPermission("stoplist.download");
  if (!session) return new Response("Not allowed.", { status: 403, headers: { "Cache-Control": "no-store" } });
  if (!(await isSwitchOn("RULES_MODE", prisma))) return new Response("Not found.", { status: 404, headers: { "Cache-Control": "no-store" } });

  const reasonParam = new URL(request.url).searchParams.get("reason");
  if (reasonParam && !isStopReason(reasonParam)) return new Response("Unknown reason.", { status: 400, headers: { "Cache-Control": "no-store" } });

  const entries = await prisma.stopListEntry.findMany({
    where: { clearedAt: null, ...(reasonParam ? { reason: reasonParam as never } : {}) },
    orderBy: [{ reason: "asc" }, { addedAt: "desc" }],
    include: { customer: { select: { name: true, phone: true } } },
  });
  const people = await prisma.user.findMany({ where: { id: { in: [...new Set(entries.map((e) => e.addedById).filter((x): x is string => !!x))] } }, select: { id: true, name: true } });
  const nameOf = new Map(people.map((p) => [p.id, p.name]));
  const rows: StopListRow[] = entries.map((e) => ({
    name: e.customer.name, phone: e.customer.phone, reason: e.reason, note: e.note, source: e.source, addedAt: e.addedAt, addedBy: (e.addedById && nameOf.get(e.addedById)) || null,
  }));

  await writeAudit(prisma, { actorId: session.user.id, action: "STOPLIST_DOWNLOADED", targetType: "StopListEntry", metadata: { reason: reasonParam ?? "ALL", rows: rows.length } });

  return new Response(stopListCsv(rows), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="stop-list${reasonParam ? "-" + reasonParam.toLowerCase() : ""}-${todayDateKey()}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
