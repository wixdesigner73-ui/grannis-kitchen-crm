import { createHash } from "node:crypto";

// Login lockout rules (docs/PLAN.md, T3). Pure functions: the database wrapper
// is src/lib/login-attempts.ts. Locks are TIME-LIMITED ONLY, so the Owner can
// never be locked out for good, and nothing here reveals whether an account exists.

export type ThrottlePolicy = {
  emailMaxFailures: number; // failed attempts for one email within the window
  ipMaxFailures: number; // failed attempts from one address within the window
  windowMs: number;
  lockMs: number;
};

export const THROTTLE_POLICY: ThrottlePolicy = {
  emailMaxFailures: 5,
  ipMaxFailures: 30,
  windowMs: 15 * 60_000,
  lockMs: 15 * 60_000,
};

export type ThrottleState = { failures: number; windowStart: Date; lockedUntil: Date | null };

export function isLocked(state: ThrottleState | null, now: Date): { locked: boolean; retryAfterMs: number } {
  if (state?.lockedUntil && state.lockedUntil.getTime() > now.getTime()) {
    return { locked: true, retryAfterMs: state.lockedUntil.getTime() - now.getTime() };
  }
  return { locked: false, retryAfterMs: 0 };
}

// The state after one more failed attempt. A lock that is still running is left
// as it is (more failures never extend it). An expired lock or window starts fresh.
export function stateAfterFailure(
  state: ThrottleState | null,
  now: Date,
  maxFailures: number,
  policy: ThrottlePolicy = THROTTLE_POLICY
): ThrottleState & { justLocked: boolean } {
  if (state && isLocked(state, now).locked) return { ...state, justLocked: false };

  const windowExpired = !state || state.lockedUntil !== null || now.getTime() - state.windowStart.getTime() >= policy.windowMs;
  const failures = windowExpired ? 1 : state.failures + 1;
  const windowStart = windowExpired ? now : state.windowStart;

  if (failures >= maxFailures) {
    return { failures, windowStart, lockedUntil: new Date(now.getTime() + policy.lockMs), justLocked: true };
  }
  return { failures, windowStart, lockedUntil: null, justLocked: false };
}

export function formatRetryMinutes(retryAfterMs: number): number {
  return Math.max(1, Math.ceil(retryAfterMs / 60_000));
}

const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

export function emailThrottleKey(email: string): string {
  return `email:${sha256(email.trim().toLowerCase())}`;
}

export function ipThrottleKey(ip: string): string {
  return `ip:${sha256(ip.trim())}`;
}

// A short, non-reversible tag of a client address for the audit log (never the address itself).
export function ipFingerprint(ip: string): string {
  return sha256(ip.trim()).slice(0, 16);
}

// The client address as seen by the server behind Railway's proxy. x-real-ip is
// preferred; otherwise the LAST x-forwarded-for entry, which is the one added by
// the nearest trusted proxy (the first entries can be forged by the client).
// A forged address only lets an attacker dodge the per-address limit; the
// per-email limit, which is the main protection, does not use it.
export function clientIpFromHeaders(headers: { get(name: string): string | null }): string {
  const real = headers.get("x-real-ip")?.trim();
  if (real) return real;
  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) {
    const parts = forwarded.split(",").map((p) => p.trim()).filter(Boolean);
    if (parts.length > 0) return parts[parts.length - 1];
  }
  return "unknown";
}
