// Safety guard: stops this project from talking to a database that is not on
// this computer. It protects the live Railway database from being touched by
// the app, `prisma` commands, seed.ts or import-real-data.ts when they are run
// from a developer machine.
//
// Behaviour (documented for the owner in docs/BACKUP.md, "Database safety guard"):
//   1. Anywhere that is NOT the Railway runtime (this PC, any Windows machine,
//      Mac, or Linux without Railway's own markers): the database host must be
//      exactly "localhost" or "127.0.0.1". Anything else is refused.
//   2. On Railway's own servers (Linux AND at least one RAILWAY_* variable that
//      Railway sets itself) the guard stays inactive, so it can never stop the
//      live app or `prisma migrate deploy` from starting. No variable has to be
//      added on Railway.
//   3. Windows is never treated as Railway, even if RAILWAY_* variables are
//      present (for example when `railway run` injects them into a local
//      command), so that case is still refused.
// Error messages never contain the URL, user, password or host.

export type GuardEnv = Record<string, string | undefined>;

export const ALLOWED_LOCAL_HOSTS: readonly string[] = ["localhost", "127.0.0.1"];

// Variables Railway sets itself on its deployments. Any one of them counts.
export const RAILWAY_MARKERS: readonly string[] = [
  "RAILWAY_PROJECT_ID",
  "RAILWAY_ENVIRONMENT_ID",
  "RAILWAY_SERVICE_ID",
  "RAILWAY_ENVIRONMENT",
  "RAILWAY_ENVIRONMENT_NAME",
];

export type GuardDecision =
  | { ok: true; reason: "local" | "railway-runtime" | "no-url" }
  | { ok: false; reason: "missing-url" | "invalid-url" | "remote-host" };

function currentPlatform(): string {
  return typeof process !== "undefined" && typeof process.platform === "string" ? process.platform : "unknown";
}

function currentEnv(): GuardEnv {
  return typeof process !== "undefined" ? process.env : {};
}

// True only on Railway's own (Linux) servers.
export function isRailwayRuntime(env: GuardEnv = currentEnv(), platform: string = currentPlatform()): boolean {
  if (platform !== "linux") return false;
  return RAILWAY_MARKERS.some((name) => (env[name] ?? "").trim() !== "");
}

// Returns the host of a postgres connection URL, or null when the URL is not
// something we can judge safely (wrong scheme, no host, several hosts,
// a `host=` override in the query string, and so on).
export function extractDatabaseHost(rawUrl: string): string | null {
  const url = rawUrl.trim();
  const match = /^postgres(?:ql)?:\/\/([^/?#]*)([/?#].*)?$/i.exec(url);
  if (!match) return null;

  const authority = match[1];
  const tail = match[2] ?? "";

  // Query parameters that could redirect the connection somewhere else.
  const queryIndex = tail.indexOf("?");
  if (queryIndex >= 0) {
    const query = tail.slice(queryIndex + 1).split("#")[0];
    for (const pair of query.split("&")) {
      const key = pair.split("=")[0].toLowerCase();
      if (["host", "hostaddr", "service", "socket"].includes(key)) return null;
    }
  }

  // The host is whatever follows the LAST "@" (so "localhost@evil.com" is evil.com).
  const at = authority.lastIndexOf("@");
  const hostPort = at >= 0 ? authority.slice(at + 1) : authority;
  if (hostPort === "" || hostPort.includes(",") || hostPort.startsWith("[")) return null;

  const portMatch = /^([^:]+)(?::(\d{1,5}))?$/.exec(hostPort);
  if (!portMatch) return null;
  return portMatch[1].toLowerCase();
}

export function checkDatabaseUrl(
  url: string | undefined,
  options: { requireUrl?: boolean; env?: GuardEnv; platform?: string } = {}
): GuardDecision {
  const env = options.env ?? currentEnv();
  const platform = options.platform ?? currentPlatform();

  // Rule 2: on Railway's own servers the guard never gets in the way.
  if (isRailwayRuntime(env, platform)) return { ok: true, reason: "railway-runtime" };

  if (url === undefined || url.trim() === "") {
    if (options.requireUrl) return { ok: false, reason: "missing-url" };
    // With no URL, the pg driver falls back to PGHOST / PGHOSTADDR, so those
    // must not point away from this computer either.
    for (const name of ["PGHOST", "PGHOSTADDR"]) {
      const value = (env[name] ?? "").trim().toLowerCase();
      if (value !== "" && !ALLOWED_LOCAL_HOSTS.includes(value)) return { ok: false, reason: "remote-host" };
    }
    return { ok: true, reason: "no-url" };
  }

  const host = extractDatabaseHost(url);
  if (host === null) return { ok: false, reason: "invalid-url" };
  if (!ALLOWED_LOCAL_HOSTS.includes(host)) return { ok: false, reason: "remote-host" };
  return { ok: true, reason: "local" };
}

export class DatabaseGuardError extends Error {
  readonly reason: string;
  constructor(reason: string) {
    super(
      "DATABASE GUARD: refusing to continue. DATABASE_URL must point to localhost or 127.0.0.1 " +
        `(${reason}). This protects the live database. Nothing was contacted. See docs/BACKUP.md.`
    );
    this.name = "DatabaseGuardError";
    this.reason = reason;
  }
}

// Throws DatabaseGuardError unless the URL is safe to use from this machine.
export function assertSafeDatabaseUrl(
  url: string | undefined,
  options: { requireUrl?: boolean; env?: GuardEnv; platform?: string } = {}
): void {
  const decision = checkDatabaseUrl(url, options);
  if (!decision.ok) throw new DatabaseGuardError(decision.reason);
}
