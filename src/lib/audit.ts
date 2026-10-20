import type { Prisma } from "@/generated/prisma/client";

// The one way important changes are written to the audit log (docs/GROUND_RULES.md
// rule 7): who, when, what, and the OLD and NEW value. Secrets are stripped before
// anything is stored, so a password, token or key can never end up in the log.

export type AuditEntry = {
  actorId: string | null; // null for events with no signed-in user (failed logins, system jobs)
  action: string;
  targetType: string;
  targetId?: string | null;
  before?: unknown;
  after?: unknown;
  metadata?: unknown;
  ip?: string | null; // already hashed (src/lib/login-throttle.ts ipFingerprint), never a raw address
};

// Audit actions the Manager's audit view leaves out (docs/PLAN.md 9.2, requirements 8).
export const OWNER_ONLY_AUDIT_ACTIONS: ReadonlySet<string> = new Set(["COST_SETTING_CHANGED", "SWITCH_CHANGED"]);

export function isOwnerOnlyAuditAction(action: string): boolean {
  return OWNER_ONLY_AUDIT_ACTIONS.has(action);
}

const SECRET_KEY = /pass(word)?|secret|token|hash|api[_-]?key|authorization|cookie|session/i;
const MAX_DEPTH = 6;
const MAX_STRING = 2000;

// A copy of `value` that is safe to store as JSON: secret-looking fields replaced,
// dates as text, long text cut, anything that is not plain data dropped.
export function redactSecrets(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value === null ? null : undefined;
  if (typeof value === "string") return value.length > MAX_STRING ? value.slice(0, MAX_STRING) + "…" : value;
  if (typeof value === "number") return Number.isFinite(value) ? value : String(value);
  if (typeof value === "boolean") return value;
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  if (depth >= MAX_DEPTH) return "[too deep]";
  if (Array.isArray(value)) return value.slice(0, 200).map((item) => redactSecrets(item, depth + 1) ?? null);
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (SECRET_KEY.test(key)) {
        out[key] = "[redacted]";
        continue;
      }
      const cleaned = redactSecrets(item, depth + 1);
      if (cleaned !== undefined) out[key] = cleaned;
    }
    return out;
  }
  return undefined; // functions, symbols
}

type JsonInput = Prisma.InputJsonValue | undefined;

function toJson(value: unknown): JsonInput {
  const cleaned = redactSecrets(value);
  if (cleaned === undefined || cleaned === null) return undefined;
  return JSON.parse(JSON.stringify(cleaned)) as Prisma.InputJsonValue;
}

export function buildAuditData(entry: AuditEntry): Prisma.AuditLogUncheckedCreateInput {
  return {
    actorId: entry.actorId,
    action: entry.action,
    targetType: entry.targetType,
    targetId: entry.targetId ?? null,
    before: toJson(entry.before),
    after: toJson(entry.after),
    metadata: toJson(entry.metadata),
    ip: entry.ip ?? null,
  };
}

// `db` is the Prisma client or a transaction, so an audit row can be written in
// the same transaction as the change it describes.
export async function writeAudit(db: { auditLog: { create: (args: { data: Prisma.AuditLogUncheckedCreateInput }) => Promise<unknown> } }, entry: AuditEntry): Promise<void> {
  await db.auditLog.create({ data: buildAuditData(entry) });
}
