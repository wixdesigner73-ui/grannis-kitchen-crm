import { describe, expect, it } from "vitest";
import {
  THROTTLE_POLICY,
  clientIpFromHeaders,
  emailThrottleKey,
  formatRetryMinutes,
  ipFingerprint,
  ipThrottleKey,
  isLocked,
  stateAfterFailure,
  type ThrottleState,
} from "@/lib/login-throttle";

const at = (minute: number, second = 0) => new Date(Date.UTC(2026, 9, 19, 10, minute, second));
const MAX = THROTTLE_POLICY.emailMaxFailures; // 5

// Applies n failures one minute apart starting at minute 0.
function failTimes(n: number, state: ThrottleState | null = null, startMinute = 0) {
  let current = state;
  let last: ReturnType<typeof stateAfterFailure> | null = null;
  for (let i = 0; i < n; i++) {
    last = stateAfterFailure(current, at(startMinute + i), MAX);
    current = { failures: last.failures, windowStart: last.windowStart, lockedUntil: last.lockedUntil };
  }
  return { state: current!, last: last! };
}

describe("lockout after repeated failures", () => {
  it("does not lock before the limit", () => {
    const { state, last } = failTimes(MAX - 1);
    expect(state.failures).toBe(MAX - 1);
    expect(last.justLocked).toBe(false);
    expect(isLocked(state, at(10)).locked).toBe(false);
  });

  it("locks on the 5th failure for 15 minutes", () => {
    const { state, last } = failTimes(MAX);
    expect(last.justLocked).toBe(true);
    expect(state.lockedUntil?.toISOString()).toBe(at(MAX - 1 + 15).toISOString());
    expect(isLocked(state, at(MAX)).locked).toBe(true);
  });

  it("tells the caller how long to wait", () => {
    const { state } = failTimes(MAX); // locked at minute 4 until minute 19
    const lock = isLocked(state, at(5));
    expect(lock.retryAfterMs).toBe(14 * 60_000);
    expect(formatRetryMinutes(lock.retryAfterMs)).toBe(14);
    expect(formatRetryMinutes(1)).toBe(1);
    expect(formatRetryMinutes(61_000)).toBe(2);
  });

  it("the lock ends by itself (never permanent)", () => {
    const { state } = failTimes(MAX);
    expect(isLocked(state, at(19)).locked).toBe(false); // exactly at lockedUntil
    expect(isLocked(state, at(60)).locked).toBe(false);
  });

  it("more failures during a lock do not extend it", () => {
    const { state } = failTimes(MAX);
    const again = stateAfterFailure(state, at(8), MAX);
    expect(again.justLocked).toBe(false);
    expect(again.lockedUntil?.toISOString()).toBe(state.lockedUntil?.toISOString());
    expect(again.failures).toBe(state.failures);
  });

  it("starts a fresh count after a lock expires", () => {
    const { state } = failTimes(MAX);
    const after = stateAfterFailure(state, at(30), MAX);
    expect(after.failures).toBe(1);
    expect(after.lockedUntil).toBeNull();
    expect(after.justLocked).toBe(false);
  });

  it("failures older than the window are forgotten", () => {
    const { state } = failTimes(3); // minutes 0, 1, 2
    const later = stateAfterFailure(state, at(16), MAX); // window (15 min) from minute 0 has passed
    expect(later.failures).toBe(1);
    expect(later.windowStart.toISOString()).toBe(at(16).toISOString());
  });

  it("failures spread across windows never lock", () => {
    let state: ThrottleState | null = null;
    for (let i = 0; i < 20; i++) {
      const next = stateAfterFailure(state, at(i * 20), MAX); // one failure every 20 minutes
      expect(next.justLocked).toBe(false);
      state = { failures: next.failures, windowStart: next.windowStart, lockedUntil: next.lockedUntil };
    }
  });

  it("the address limit is separate and higher", () => {
    let state: ThrottleState | null = null;
    let lockedAt = 0;
    for (let i = 1; i <= THROTTLE_POLICY.ipMaxFailures; i++) {
      const next = stateAfterFailure(state, at(0, i), THROTTLE_POLICY.ipMaxFailures);
      state = { failures: next.failures, windowStart: next.windowStart, lockedUntil: next.lockedUntil };
      if (next.justLocked) lockedAt = i;
    }
    expect(lockedAt).toBe(THROTTLE_POLICY.ipMaxFailures);
  });

  it("an unknown state is not locked", () => {
    expect(isLocked(null, at(0))).toEqual({ locked: false, retryAfterMs: 0 });
  });
});

describe("keys and fingerprints", () => {
  it("email keys ignore case and spaces, and differ per email", () => {
    expect(emailThrottleKey(" Admin@Grannis.Kitchen ")).toBe(emailThrottleKey("admin@grannis.kitchen"));
    expect(emailThrottleKey("a@x.com")).not.toBe(emailThrottleKey("b@x.com"));
    expect(emailThrottleKey("a@x.com")).toMatch(/^email:[0-9a-f]{64}$/);
  });

  it("never contain the raw email or address", () => {
    expect(emailThrottleKey("admin@grannis.kitchen")).not.toContain("admin");
    expect(ipThrottleKey("203.0.113.9")).not.toContain("203.0.113.9");
    expect(ipThrottleKey("203.0.113.9")).toMatch(/^ip:[0-9a-f]{64}$/);
    expect(ipFingerprint("203.0.113.9")).toMatch(/^[0-9a-f]{16}$/);
  });
});

describe("clientIpFromHeaders", () => {
  const headers = (values: Record<string, string>) => ({ get: (name: string) => values[name.toLowerCase()] ?? null });

  it("prefers x-real-ip", () => {
    expect(clientIpFromHeaders(headers({ "x-real-ip": "203.0.113.9", "x-forwarded-for": "1.1.1.1, 2.2.2.2" }))).toBe("203.0.113.9");
  });
  it("otherwise takes the LAST x-forwarded-for entry (the first can be forged)", () => {
    expect(clientIpFromHeaders(headers({ "x-forwarded-for": "6.6.6.6, 203.0.113.9" }))).toBe("203.0.113.9");
    expect(clientIpFromHeaders(headers({ "x-forwarded-for": " 203.0.113.9 " }))).toBe("203.0.113.9");
  });
  it("falls back to unknown", () => {
    expect(clientIpFromHeaders(headers({}))).toBe("unknown");
    expect(clientIpFromHeaders(headers({ "x-forwarded-for": " , " }))).toBe("unknown");
  });
});
