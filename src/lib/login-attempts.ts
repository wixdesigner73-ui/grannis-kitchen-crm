import "server-only";
import { prisma } from "@/lib/prisma";
import {
  THROTTLE_POLICY,
  emailThrottleKey,
  ipFingerprint,
  ipThrottleKey,
  isLocked,
  stateAfterFailure,
  type ThrottleState,
} from "@/lib/login-throttle";

// Database side of the login lockout. The rules are in src/lib/login-throttle.ts.

async function readState(key: string): Promise<ThrottleState | null> {
  const row = await prisma.loginAttempt.findUnique({ where: { key } });
  return row ? { failures: row.failures, windowStart: row.windowStart, lockedUntil: row.lockedUntil } : null;
}

// Is this email, or this address, currently locked? Never says which one.
export async function checkLoginAllowed(email: string, ip: string, now = new Date()): Promise<{ allowed: boolean; retryAfterMs: number }> {
  const [emailState, ipState] = await Promise.all([readState(emailThrottleKey(email)), readState(ipThrottleKey(ip))]);
  const a = isLocked(emailState, now);
  const b = isLocked(ipState, now);
  const retryAfterMs = Math.max(a.retryAfterMs, b.retryAfterMs);
  return { allowed: !a.locked && !b.locked, retryAfterMs };
}

async function recordFailureFor(key: string, maxFailures: number, now: Date): Promise<boolean> {
  const next = stateAfterFailure(await readState(key), now, maxFailures);
  await prisma.loginAttempt.upsert({
    where: { key },
    update: { failures: next.failures, windowStart: next.windowStart, lockedUntil: next.lockedUntil },
    create: { key, failures: next.failures, windowStart: next.windowStart, lockedUntil: next.lockedUntil },
  });
  return next.justLocked;
}

// Counts one failed attempt against the email and the address. Returns true if
// this attempt caused a new lock. Writes an audit entry (no raw email or address).
export async function recordLoginFailure(
  email: string,
  ip: string,
  userId: string | null,
  now = new Date()
): Promise<{ locked: boolean }> {
  const [emailLocked, ipLocked] = await Promise.all([
    recordFailureFor(emailThrottleKey(email), THROTTLE_POLICY.emailMaxFailures, now),
    recordFailureFor(ipThrottleKey(ip), THROTTLE_POLICY.ipMaxFailures, now),
  ]);
  const locked = emailLocked || ipLocked;
  // Audit entries for known accounts and for every new lock. Plain failures for
  // unknown emails are counted but not written, so an attacker cannot flood the log.
  if (userId !== null || locked) {
    await prisma.auditLog.create({
      data: {
        actorId: userId,
        action: locked ? "LOGIN_LOCKED" : "LOGIN_FAILED",
        targetType: "User",
        targetId: userId,
        ip: ipFingerprint(ip),
        metadata: { lockMinutes: locked ? THROTTLE_POLICY.lockMs / 60_000 : undefined, knownAccount: userId !== null },
      },
    });
  }
  return { locked };
}

// A successful sign-in clears the email's counter (the address counter simply ages out).
export async function clearLoginFailures(email: string): Promise<void> {
  await prisma.loginAttempt.deleteMany({ where: { key: emailThrottleKey(email) } });
}
