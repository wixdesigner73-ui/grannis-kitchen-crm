import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { isAuthorizedCron } from "@/lib/schedule/cron-auth";
import { runScheduled } from "@/lib/schedule/run-db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// T-SCHEDULE: called by Railway's scheduler every 10 minutes. Nobody is signed in, so it is protected by the shared secret CRON_SECRET
// (a Railway variable; see docs/SCHEDULER.md). The secret is checked BEFORE anything else happens, and a wrong or missing one gets a bare
// 401. Whether the call does anything is decided by the Settings (src/lib/schedule/decide.ts); calling it twice is harmless.
const NO_STORE = { "Cache-Control": "no-store" };

export async function POST(req: NextRequest) {
  if (!isAuthorizedCron(req.headers.get("authorization"), process.env.CRON_SECRET)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: NO_STORE });
  }

  const outcome = await runScheduled(prisma);
  if (outcome.status === "FAILED") {
    // The reason is in the audit log (and on the dashboard for the Owner and Manager); the caller only needs to know it failed.
    return NextResponse.json({ status: "failed" }, { status: 500, headers: NO_STORE });
  }
  if (outcome.status === "SKIPPED") {
    return NextResponse.json({ status: "skipped", reason: outcome.reason }, { headers: NO_STORE });
  }
  return NextResponse.json({ status: "ran", assigned: outcome.assigned, agentsUsed: outcome.agentsUsed, returnedToPool: outcome.returnedToPool }, { headers: NO_STORE });
}
