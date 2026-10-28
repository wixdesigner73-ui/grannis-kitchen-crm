import { prisma } from "@/lib/prisma";
import { hasPermission } from "@/lib/dal";
import { writeAudit } from "@/lib/audit";
import { isSwitchOn } from "@/lib/settings/store";
import { isValidId } from "@/lib/validation";
import { fileRows } from "@/lib/whatsapp/db";
import { buildCsv, buildXlsx, fileNameFor } from "@/lib/whatsapp/file";

// Downloads one daily WhatsApp file, built from the layout saved inside the batch. Owner, Manager and the WhatsApp
// operator only, and only while WHATSAPP_MODE is ON. A cancelled batch has no file. Every download is audit-logged.
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" };

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const session = await hasPermission("whatsapp.generateFile");
  if (!session) return new Response("Not allowed.", { status: 403, headers: NO_STORE });
  if (!(await isSwitchOn("WHATSAPP_MODE", prisma))) return new Response("Not found.", { status: 404, headers: NO_STORE });

  const { id } = await context.params;
  if (!isValidId(id)) return new Response("Not found.", { status: 404, headers: NO_STORE });
  const batch = await prisma.whatsappBatch.findUnique({ where: { id }, select: { status: true } });
  if (!batch || batch.status === "CANCELLED") return new Response("Not found.", { status: 404, headers: NO_STORE });
  const file = await fileRows(prisma, id);
  if (!file) return new Response("Not found.", { status: 404, headers: NO_STORE });

  const name = fileNameFor(file.forDate, file.layout.format);
  await writeAudit(prisma, { actorId: session.user.id, action: "WHATSAPP_FILE_DOWNLOADED", targetType: "WhatsappBatch", targetId: id, metadata: { rows: file.rows.length, format: file.layout.format, status: batch.status } });

  const headers = { ...NO_STORE, "Content-Disposition": `attachment; filename="${name}"` };
  if (file.layout.format === "XLSX") {
    const bytes = await buildXlsx(file.layout, file.rows);
    return new Response(Buffer.from(bytes), { headers: { ...headers, "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" } });
  }
  return new Response(buildCsv(file.layout, file.rows), { headers: { ...headers, "Content-Type": "text/csv; charset=utf-8" } });
}
