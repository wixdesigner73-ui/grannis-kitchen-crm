import { handlePreview } from "@/lib/etaps/upload-request";

// Checks an etaps report and returns what saving it would do. Writes nothing.
// Owner/Manager only, only while LEDGER_MODE is ON (see src/lib/etaps/upload-request.ts).
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  return handlePreview(request);
}
