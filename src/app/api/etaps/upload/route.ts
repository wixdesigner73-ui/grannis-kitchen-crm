import { handleUpload } from "@/lib/etaps/upload-request";

// Saves an etaps report exactly as previewed, in one transaction. Owner/Manager only, only while
// LEDGER_MODE is ON; a wrong-day file can be forced by the Owner only (src/lib/etaps/upload-request.ts).
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  return handleUpload(request);
}
