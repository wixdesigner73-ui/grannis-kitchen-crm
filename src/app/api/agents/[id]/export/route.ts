import { prisma } from "@/lib/prisma";
import { hasPermission } from "@/lib/dal";
import { writeAudit } from "@/lib/audit";
import { csvRow } from "@/lib/assign/record-db";
import { agentSection, EXPORT_MAX, HISTORY_SECTIONS, type HistorySection } from "@/lib/assign/history-db";
import { resolveDateRange, type DateRangeKey } from "@/lib/date-range";
import { PERIOD_KEYS } from "@/components/dashboard-period-form";
import { isValidDateKey, todayDateKey } from "@/lib/time";
import { isValidId } from "@/lib/validation";

// One section of an agent's history as a CSV, for the period chosen on the screen. Owner and Manager; written to the audit log.
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const session = await hasPermission("agents.export");
  if (!session) return new Response("Not allowed.", { status: 403, headers: { "Cache-Control": "no-store" } });
  const { id } = await ctx.params;
  if (!isValidId(id)) return new Response("Unknown agent.", { status: 400, headers: { "Cache-Control": "no-store" } });
  const agent = await prisma.user.findUnique({ where: { id }, select: { id: true, name: true, role: true } });
  if (!agent || agent.role !== "AGENT") return new Response("Unknown agent.", { status: 404, headers: { "Cache-Control": "no-store" } });

  const q = new URL(request.url).searchParams;
  const section = (HISTORY_SECTIONS as readonly string[]).includes(q.get("section") ?? "") ? (q.get("section") as HistorySection) : "calls";
  const range: DateRangeKey = (PERIOD_KEYS as readonly string[]).includes(q.get("range") ?? "") ? (q.get("range") as DateRangeKey) : "today";
  const from = q.get("from") && isValidDateKey(q.get("from")!) ? q.get("from")! : undefined;
  const to = q.get("to") && isValidDateKey(q.get("to")!) ? q.get("to")! : undefined;
  const period = resolveDateRange(range, from, to);

  const table = await agentSection(prisma, id, period, section, 1, todayDateKey(), EXPORT_MAX);
  await writeAudit(prisma, { actorId: session.user.id, action: "AGENT_HISTORY_EXPORTED", targetType: "User", targetId: id, metadata: { section, range, from, to, rows: table.rows.length, agent: agent.name } });
  const body = [csvRow(table.columns), ...table.rows.map((r) => csvRow(r))].join("\r\n");
  return new Response("\uFEFF" + body + "\r\n", {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="agent-${section}-${todayDateKey()}.csv"`, "Cache-Control": "no-store" },
  });
}
