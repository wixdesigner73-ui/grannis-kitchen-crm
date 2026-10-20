import bcrypt from "bcryptjs";
import { describe, expect, it } from "vitest";
import { checkNewPassword, describePasswordProblems, hashPassword, verifyPasswordEqualTime } from "@/lib/password";

describe("checkNewPassword", () => {
  it("accepts a good password", () => {
    expect(checkNewPassword("correct horse 42 battery")).toEqual([]);
    expect(checkNewPassword("Kitchen2026ok")).toEqual([]);
  });

  it("counts length by characters for the minimum and bytes for the maximum", () => {
    expect(checkNewPassword("abcde12345")).toEqual([]); // exactly 10
    expect(checkNewPassword("abcde1234")).toContain("TOO_SHORT");
    expect(checkNewPassword("a1".repeat(36))).toEqual([]); // 72 bytes
    expect(checkNewPassword("a1".repeat(36) + "x")).toContain("TOO_LONG"); // 73
    expect(checkNewPassword("é1".repeat(30))).toContain("TOO_LONG"); // 90 bytes, 60 characters
  });

  it("needs a letter and a digit", () => {
    expect(checkNewPassword("abcdefghijkl")).toEqual(["NEEDS_DIGIT"]);
    expect(checkNewPassword("123456789012")).toEqual(["NEEDS_LETTER"]);
    expect(checkNewPassword("!!!!!!!!!!!!")).toEqual(["NEEDS_LETTER", "NEEDS_DIGIT"]);
  });

  it("accepts letters and digits from other scripts", () => {
    expect(checkNewPassword("پاسورڈ-۱۲۳۴۵۶۷")).toEqual([]);
  });

  it.each(["ChangeMe123!", "changeme123!", "AGENTPASS123!", "Password123!", "1234567890"])("rejects the well-known password %s", (p) => {
    expect(checkNewPassword(p)).toContain("KNOWN_WEAK");
  });

  it("rejects the current password again", () => {
    expect(checkNewPassword("Kitchen2026ok", { currentPassword: "Kitchen2026ok" })).toEqual(["SAME_AS_CURRENT"]);
    expect(checkNewPassword("Kitchen2026ok", { currentPassword: "Other2026ok!" })).toEqual([]);
  });

  it("rejects a password containing the email name", () => {
    expect(checkNewPassword("sara.ahmed-2026x", { email: "sara.ahmed@grannis.kitchen" })).toContain("CONTAINS_EMAIL");
    expect(checkNewPassword("Kitchen2026ok", { email: "sara.ahmed@grannis.kitchen" })).toEqual([]);
    expect(checkNewPassword("abc12345ok", { email: "abc@x.com" })).toEqual([]); // name too short to matter
  });

  it("explains every problem in plain words", () => {
    expect(describePasswordProblems(["TOO_SHORT", "NEEDS_DIGIT"])).toBe("Password must be at least 10 characters, at least one number.");
  });
});

describe("verifyPasswordEqualTime", () => {
  it("accepts the right password and rejects a wrong one", async () => {
    const hash = await hashPassword("Kitchen2026ok");
    expect(await verifyPasswordEqualTime("Kitchen2026ok", hash)).toBe(true);
    expect(await verifyPasswordEqualTime("wrong-password-1", hash)).toBe(false);
  });

  it("hashes with bcrypt cost 12, like the existing hashes", async () => {
    const hash = await hashPassword("Kitchen2026ok");
    expect(bcrypt.getRounds(hash)).toBe(12);
  });

  it.each([null, undefined, ""])("returns false, never true, when there is no stored hash (%j)", async (stored) => {
    expect(await verifyPasswordEqualTime("anything-at-all-1", stored)).toBe(false);
  });

  it("still does real hashing work when the user is missing (so timing does not reveal it)", async () => {
    const start = performance.now();
    await verifyPasswordEqualTime("anything-at-all-1", null);
    const elapsed = performance.now() - start;
    // A cost-12 bcrypt comparison takes tens of milliseconds at the very least;
    // an early return would take well under one.
    expect(elapsed).toBeGreaterThan(10);
  });
});
