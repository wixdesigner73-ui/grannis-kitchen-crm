import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { isSessionRevoked } from "@/lib/session-validity";
import type { Role } from "@/generated/prisma/enums";

// Data Access Layer: the single place that actually enforces authorization.
// Proxy (src/proxy.ts) only does optimistic redirects from the cookie; every
// protected layout/page/action must call one of these before touching data.
//
// The session cookie only proves who signed in. On every request the user is
// re-read from the database (once per request, cached), so a deactivated or
// deleted user, a changed or reset password (sessionVersion) and a changed role
// take effect immediately instead of when the cookie expires.

export type AppSession = {
  user: {
    id: string;
    role: Role; // the CURRENT role from the database, not the one in the cookie
    name: string | null;
    email: string | null;
    mustChangePassword: boolean;
  };
};

type SessionLookup =
  | { status: "none" }
  | { status: "revoked" }
  | { status: "ok"; session: AppSession };

const lookupSession = cache(async (): Promise<SessionLookup> => {
  const session = await auth();
  if (!session?.user?.id) return { status: "none" };

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { id: true, name: true, email: true, role: true, agentStatus: true, sessionVersion: true, mustChangePassword: true },
  });
  // Gone, deactivated, or the password/version moved on: see src/lib/session-validity.ts.
  if (isSessionRevoked(session.user.sessionVersion, user)) return { status: "revoked" };
  if (!user) return { status: "revoked" }; // (narrows the type; isSessionRevoked already said so)

  return {
    status: "ok",
    session: {
      user: { id: user.id, role: user.role, name: user.name, email: user.email, mustChangePassword: user.mustChangePassword },
    },
  };
});

// For pages that work with or without a login (the login page, the home redirect).
// A revoked session is treated as no session.
export async function getSession(): Promise<AppSession | null> {
  const lookup = await lookupSession();
  return lookup.status === "ok" ? lookup.session : null;
}

export async function requireSession(options: { allowPasswordChange?: boolean } = {}): Promise<AppSession> {
  const lookup = await lookupSession();
  if (lookup.status === "none") redirect("/login");
  // The cookie is still there but no longer valid: clear it, then go to the login page.
  if (lookup.status === "revoked") redirect("/api/session/invalid");
  if (lookup.session.user.mustChangePassword && !options.allowPasswordChange) redirect("/account/password");
  return lookup.session;
}

export async function requireRole(...roles: Role[]): Promise<AppSession> {
  const session = await requireSession();
  if (!roles.includes(session.user.role)) {
    redirect(session.user.role === "ADMIN" ? "/admin" : "/agent");
  }
  return session;
}
