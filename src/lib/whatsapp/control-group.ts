// The never-messaged control group (requirements 1 and 9). A customer is in it when a fixed hash of their ID falls below
// the percentage (setting, default 10). The assignment is computed, never stored, so it is stable: the same customer is
// always in the same bucket, and raising the percentage only ADDS people. It excludes from WhatsApp only; agents still call
// these customers. Pure.

import { createHash } from "node:crypto";

const SALT = "gk-whatsapp-control-v1"; // never changed: changing it would reshuffle the whole group

export function controlBucket(customerId: string): number {
  const digest = createHash("sha256").update(`${SALT}:${customerId}`).digest();
  return digest.readUInt32BE(0) % 100; // 0 to 99
}

export function isControlGroup(customerId: string, percent: number): boolean {
  return percent > 0 && controlBucket(customerId) < percent;
}
