import { handleClearOldFiles } from "@/lib/etaps/upload-request";

// Removes stored copies of uploaded report files older than UPLOAD_RAW_RETENTION_DAYS. Owner/Manager only,
// only while LEDGER_MODE is ON.
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  return handleClearOldFiles(request);
}
