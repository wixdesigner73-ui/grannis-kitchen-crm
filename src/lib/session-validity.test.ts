import { describe, expect, it } from "vitest";
import { isSessionRevoked } from "@/lib/session-validity";

const active = (sessionVersion: number) => ({ agentStatus: "ACTIVE" as const, sessionVersion });

describe("isSessionRevoked", () => {
  it("keeps a normal session", () => {
    expect(isSessionRevoked(0, active(0))).toBe(false);
    expect(isSessionRevoked(3, active(3))).toBe(false);
  });

  it("keeps a session from before versions existed (no version = 0) while the user's version is 0", () => {
    expect(isSessionRevoked(undefined, active(0))).toBe(false);
  });

  it("revokes when the password was changed or reset (the user's version moved on)", () => {
    expect(isSessionRevoked(0, active(1))).toBe(true);
    expect(isSessionRevoked(undefined, active(1))).toBe(true);
    expect(isSessionRevoked(2, active(3))).toBe(true);
  });

  it("revokes a session carrying a version the user never had", () => {
    expect(isSessionRevoked(5, active(0))).toBe(true);
  });

  it("revokes a deactivated user at once, whatever the version", () => {
    expect(isSessionRevoked(0, { agentStatus: "INACTIVE", sessionVersion: 0 })).toBe(true);
  });

  it("revokes when the user no longer exists", () => {
    expect(isSessionRevoked(0, null)).toBe(true);
  });
});
