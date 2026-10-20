import { summarizeCspReport } from "@/lib/security-headers";

// Receives Content-Security-Policy violation reports (the policy is report-only).
// Writes one safe line per report to the server log: the rule and the blocked
// ORIGIN only. Nothing is stored. Bodies over 10 KB are ignored.
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const text = await request.text();
    if (text.length <= 10_000) {
      const summary = summarizeCspReport(JSON.parse(text));
      if (summary) console.warn(`[csp-report] ${summary}`);
    }
  } catch {
    // an unreadable report is simply ignored
  }
  return new Response(null, { status: 204 });
}
