// Decides whether a signed-in cookie is still valid, given the user's CURRENT
// database row. Pure, so it is tested. Used by src/lib/dal.ts on every request.

export type SessionUserState = { agentStatus: "ACTIVE" | "INACTIVE"; sessionVersion: number } | null;

export function isSessionRevoked(cookieSessionVersion: number | undefined, user: SessionUserState): boolean {
  if (user === null) return true; // the user no longer exists
  if (user.agentStatus === "INACTIVE") return true; // deactivated: signed out at once
  // A cookie from before the version existed carries none: it counts as 0, so
  // sessions that exist when this is released stay valid until the user's version moves.
  return (cookieSessionVersion ?? 0) !== user.sessionVersion;
}
