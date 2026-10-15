import "server-only";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import type { Role } from "@/generated/prisma/enums";

// Data Access Layer: the single place that actually enforces authorization.
// Proxy (src/proxy.ts) only does optimistic redirects; every protected
// layout/page/action must call one of these before touching data.
export async function requireSession() {
  const session = await auth();
  if (!session) redirect("/login");
  return session;
}

export async function requireRole(...roles: Role[]) {
  const session = await requireSession();
  if (!roles.includes(session.user.role)) {
    redirect(session.user.role === "ADMIN" ? "/admin" : "/agent");
  }
  return session;
}
