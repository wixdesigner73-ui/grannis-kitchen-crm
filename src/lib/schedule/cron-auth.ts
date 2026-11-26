import { createHash, timingSafeEqual } from "node:crypto";

// The scheduler endpoint is not behind a login (nobody is signed in when Railway calls it); it is protected by a shared secret that
// lives only in Railway's variables (CRON_SECRET). The caller sends "Authorization: Bearer <secret>".
// Both sides are hashed first so the comparison takes the same time whatever the lengths, and a missing or short secret refuses everything
// (so a forgotten variable can never open the endpoint).
export const MIN_SECRET_LENGTH = 32;

export function isAuthorizedCron(authorizationHeader: string | null | undefined, secret: string | undefined): boolean {
  if (!secret || secret.length < MIN_SECRET_LENGTH) return false;
  if (!authorizationHeader) return false;
  const match = /^Bearer (\S+)$/.exec(authorizationHeader);
  if (!match) return false;
  const given = createHash("sha256").update(match[1]).digest();
  const expected = createHash("sha256").update(secret).digest();
  return timingSafeEqual(given, expected);
}
