import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

// Health check for the hosting platform (Railway healthcheckPath). Answers 200
// only if the database answers a trivial query within 3 seconds. It reveals
// nothing about the system: no version, no names, no counts.
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

export async function GET() {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      prisma.$queryRaw`SELECT 1`,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("timeout")), 3000);
      }),
    ]);
    return NextResponse.json({ status: "ok" }, { headers: NO_STORE });
  } catch {
    return NextResponse.json({ status: "unavailable" }, { status: 503, headers: NO_STORE });
  } finally {
    if (timer) clearTimeout(timer);
  }
}
