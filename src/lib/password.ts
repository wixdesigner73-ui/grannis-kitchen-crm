import { randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";

// Password rules for NEW passwords only (docs/PLAN.md, T3). Existing passwords
// are never re-checked, so nobody is locked out by a stricter rule.
export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_BYTES = 72; // bcrypt ignores everything after 72 bytes
export const BCRYPT_COST = 12; // same as the existing hashes

export type PasswordProblem =
  | "TOO_SHORT"
  | "TOO_LONG"
  | "NEEDS_LETTER"
  | "NEEDS_DIGIT"
  | "KNOWN_WEAK"
  | "SAME_AS_CURRENT"
  | "CONTAINS_EMAIL";

export const PASSWORD_PROBLEM_LABELS: Record<PasswordProblem, string> = {
  TOO_SHORT: `at least ${PASSWORD_MIN_LENGTH} characters`,
  TOO_LONG: `no more than ${PASSWORD_MAX_BYTES} bytes`,
  NEEDS_LETTER: "at least one letter",
  NEEDS_DIGIT: "at least one number",
  KNOWN_WEAK: "not a well-known or demo password",
  SAME_AS_CURRENT: "different from the current password",
  CONTAINS_EMAIL: "not contain your email address",
};

// The passwords printed in the README / seed data and a few of the most common
// ones. Compared in lower case.
const KNOWN_WEAK_PASSWORDS = new Set(
  [
    "ChangeMe123!",
    "AgentPass123!",
    "password123",
    "password1234",
    "Password123!",
    "1234567890",
    "qwerty12345",
    "letmein1234",
    "welcome1234",
    "admin12345",
    "grannis12345",
  ].map((p) => p.toLowerCase())
);

export function checkNewPassword(
  password: string,
  context: { email?: string; currentPassword?: string } = {}
): PasswordProblem[] {
  const problems: PasswordProblem[] = [];
  if (password.length < PASSWORD_MIN_LENGTH) problems.push("TOO_SHORT");
  if (Buffer.byteLength(password, "utf8") > PASSWORD_MAX_BYTES) problems.push("TOO_LONG");
  if (!/\p{L}/u.test(password)) problems.push("NEEDS_LETTER");
  if (!/\p{N}/u.test(password)) problems.push("NEEDS_DIGIT");
  if (KNOWN_WEAK_PASSWORDS.has(password.toLowerCase())) problems.push("KNOWN_WEAK");
  if (context.currentPassword !== undefined && password === context.currentPassword) problems.push("SAME_AS_CURRENT");
  const local = context.email?.split("@")[0]?.toLowerCase();
  if (local && local.length >= 4 && password.toLowerCase().includes(local)) problems.push("CONTAINS_EMAIL");
  return problems;
}

export function describePasswordProblems(problems: PasswordProblem[]): string {
  return `Password must be ${problems.map((p) => PASSWORD_PROBLEM_LABELS[p]).join(", ")}.`;
}

export function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_COST);
}

// A real bcrypt hash (same cost as real ones) of a random value nobody knows,
// created once per process. Used so a login for a user that does not exist
// takes as long as one for a user that does (no timing leak of which emails exist).
let dummyHash: Promise<string> | null = null;
function getDummyHash(): Promise<string> {
  dummyHash ??= bcrypt.hash(randomUUID(), BCRYPT_COST);
  return dummyHash;
}

// Always runs one bcrypt comparison. With no stored hash (user missing or not
// allowed to sign in) the comparison runs against the dummy hash and the answer is false.
export async function verifyPasswordEqualTime(password: string, storedHash: string | null | undefined): Promise<boolean> {
  const hash = storedHash || (await getDummyHash());
  const matches = await bcrypt.compare(password, hash);
  return Boolean(storedHash) && matches;
}
