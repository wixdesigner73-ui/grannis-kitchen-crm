// T-HISTORY: the safety checks before the import may touch a database that is NOT on this computer. Pure: the script
// reads the facts (host, files, manifest, receipt) and asks this module whether it may go ahead. See docs/HISTORY_IMPORT.md.
// A local database (localhost / 127.0.0.1) needs none of this. A remote one needs ALL of it for an apply, and a dry run
// must have produced a fresh receipt first. Secrets are never part of any value here: only host NAMES.

import { createHash } from "node:crypto";

export const LOCAL_HOSTS = ["localhost", "127.0.0.1", "::1"];
export const RECEIPT_MAX_AGE_HOURS = 24;
export const BACKUP_MAX_AGE_HOURS = 3;
export const BACKUP_COUNT_TOLERANCE = 0.02; // live Customer / Order counts may differ from the backup's by 2%

export function hostOfUrl(url: string): string | null {
  try { return new URL(url).hostname.toLowerCase(); } catch { return null; }
}
export const isLocalHost = (host: string | null) => host !== null && LOCAL_HOSTS.includes(host);

export type Receipt = { id: string; createdAt: string; host: string; fileSha256s: string[]; planHash: string; migrations: number };

export function makeReceipt(input: { host: string; fileSha256s: string[]; planHash: string; migrations: number; now: Date }): Receipt {
  const body = { host: input.host.toLowerCase(), fileSha256s: [...input.fileSha256s].sort(), planHash: input.planHash, migrations: input.migrations };
  const id = createHash("sha256").update(JSON.stringify(body) + input.now.toISOString()).digest("hex").slice(0, 12);
  return { id, createdAt: input.now.toISOString(), ...body };
}

export const confirmPhrase = (host: string, receiptId: string) => `IMPORT ${host.toLowerCase()} ${receiptId}`;

export type BackupManifest = { createdUtc: string; rowCounts: Record<string, number> };

export type GuardInput = {
  mode: "dry-run" | "apply";
  databaseUrl: string;
  expectHost?: string | null;
  confirm?: string | null;
  receipt?: Receipt | null;
  backup?: BackupManifest | null;
  fileSha256s: string[];
  planHash?: string | null; // recomputed by the apply from the same files (must equal the receipt's)
  liveCounts?: { Customer: number; Order: number } | null;
  unconfirmedAgentNames: number;
  now: Date;
};

export type GuardResult = { ok: true; local: boolean } | { ok: false; reasons: string[] };

export function checkRun(input: GuardInput): GuardResult {
  const host = hostOfUrl(input.databaseUrl);
  if (!host) return { ok: false, reasons: ["The database address could not be read."] };
  if (isLocalHost(host)) return { ok: true, local: true };

  const reasons: string[] = [];
  const expect = (input.expectHost ?? "").trim().toLowerCase();
  if (expect === "") reasons.push("A remote database needs --expect-host with the host name you expect.");
  else if (expect !== host) reasons.push("The host in the database address is not the host you typed (--expect-host). Nothing was touched.");
  if (input.mode === "dry-run") return reasons.length ? { ok: false, reasons } : { ok: true, local: false };

  const r = input.receipt;
  if (!r) reasons.push("No dry-run receipt: run the dry run against this database first (mandatory).");
  else {
    if (r.host !== host) reasons.push("The receipt was made for a different host.");
    if (input.now.getTime() - new Date(r.createdAt).getTime() > RECEIPT_MAX_AGE_HOURS * 3_600_000) reasons.push(`The receipt is older than ${RECEIPT_MAX_AGE_HOURS} hours: run the dry run again.`);
    if (JSON.stringify([...input.fileSha256s].sort()) !== JSON.stringify([...r.fileSha256s].sort())) reasons.push("The files are not the ones the dry run saw.");
    if (input.planHash && r.planHash !== input.planHash) reasons.push("The plan changed since the dry run (the database moved on). Run the dry run again.");
    if (input.confirm !== confirmPhrase(host, r.id)) reasons.push(`The confirmation text is wrong. Type exactly: ${confirmPhrase(host, r.id)}`);
  }
  const b = input.backup;
  if (!b) reasons.push("No backup manifest: make a fresh backup (docs/BACKUP.md) and pass its .manifest.json.");
  else {
    if (input.now.getTime() - new Date(b.createdUtc).getTime() > BACKUP_MAX_AGE_HOURS * 3_600_000) reasons.push(`The backup is older than ${BACKUP_MAX_AGE_HOURS} hours: make a fresh one right before the import.`);
    const live = input.liveCounts;
    if (live) {
      for (const k of ["Customer", "Order"] as const) {
        const was = b.rowCounts[k] ?? 0;
        if (was > 0 && Math.abs(live[k] - was) / was > BACKUP_COUNT_TOLERANCE) reasons.push(`The live ${k} count differs from the backup's by more than ${BACKUP_COUNT_TOLERANCE * 100}%: the backup is not of this database or is stale.`);
      }
    }
  }
  if (input.unconfirmedAgentNames > 0) reasons.push(`${input.unconfirmedAgentNames} call-agent name(s) are not confirmed yet.`);
  return reasons.length ? { ok: false, reasons } : { ok: true, local: false };
}
