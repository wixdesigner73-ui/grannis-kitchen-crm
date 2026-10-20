import { describe, expect, it } from "vitest";
import {
  DatabaseGuardError,
  RAILWAY_MARKERS,
  assertSafeDatabaseUrl,
  checkDatabaseUrl,
  extractDatabaseHost,
  isRailwayRuntime,
} from "@/lib/db-guard";

const LOCAL_WINDOWS = { env: {}, platform: "win32" } as const;
const RAILWAY_LINUX = { env: { RAILWAY_PROJECT_ID: "abc" }, platform: "linux" } as const;

describe("extractDatabaseHost", () => {
  it.each([
    ["postgresql://u:p@localhost:5432/db", "localhost"],
    ["postgres://u:p@LOCALHOST/db", "localhost"],
    ["postgresql://u:p@127.0.0.1:5432/db?sslmode=disable", "127.0.0.1"],
    ["postgresql://u@localhost/db", "localhost"],
    ["postgresql://gk_dev:p%40ss%3Aw@localhost:5432/gk_crm_dev?schema=public", "localhost"],
    ["  postgresql://u:p@localhost/db  ", "localhost"],
    ["postgresql://u:p@db.example.com:5432/db", "db.example.com"],
    ["postgresql://localhost@evil.com/db", "evil.com"],
    ["postgresql://u:p@localhost:5432@evil.com/db", "evil.com"],
  ])("%s -> %s", (url, host) => {
    expect(extractDatabaseHost(url)).toBe(host);
  });

  it.each([
    ["not a url"],
    ["mysql://u:p@localhost/db"],
    ["postgresql://"],
    ["postgresql:///db"],
    ["postgresql://u:p@/db"],
    ["postgresql://u:p@[::1]:5432/db"],
    ["postgresql://u:p@localhost,evil.com/db"],
    ["postgresql://u:p@localhost/db?host=evil.com"],
    ["postgresql://u:p@localhost/db?sslmode=require&HostAddr=1.2.3.4"],
    ["postgresql://u:p@localhost/db?service=live"],
    [""],
  ])("cannot judge %s", (url) => {
    expect(extractDatabaseHost(url)).toBeNull();
  });
});

describe("isRailwayRuntime", () => {
  it.each(RAILWAY_MARKERS)("linux + %s is Railway", (marker) => {
    expect(isRailwayRuntime({ [marker]: "x" }, "linux")).toBe(true);
  });
  it("linux without markers is not Railway", () => {
    expect(isRailwayRuntime({}, "linux")).toBe(false);
  });
  it("empty or blank markers do not count", () => {
    expect(isRailwayRuntime({ RAILWAY_PROJECT_ID: "", RAILWAY_SERVICE_ID: "  " }, "linux")).toBe(false);
  });
  it.each(["win32", "darwin"])("%s is never Railway, even with markers", (platform) => {
    expect(isRailwayRuntime({ RAILWAY_PROJECT_ID: "abc", RAILWAY_ENVIRONMENT_ID: "def" }, platform)).toBe(false);
  });
});

describe("guard on this PC (Windows, no Railway markers): strict", () => {
  it.each([
    "postgresql://gk_dev:pw@localhost:5432/gk_crm_dev",
    "postgresql://gk_dev:pw@127.0.0.1:5432/gk_crm_dev",
    "postgres://gk_dev:pw@LocalHost/gk_crm_dev?sslmode=disable",
  ])("allows %s", (url) => {
    expect(checkDatabaseUrl(url, LOCAL_WINDOWS)).toEqual({ ok: true, reason: "local" });
  });

  it.each([
    "postgresql://u:pw@db.railway.internal:5432/railway",
    "postgresql://u:pw@roundhouse.proxy.rlwy.net:12345/railway",
    "postgresql://u:pw@10.0.0.5:5432/db",
    "postgresql://u:pw@0.0.0.0:5432/db",
    "postgresql://u:pw@[::1]:5432/db",
    "postgresql://u:pw@localhost.evil.com/db",
    "postgresql://u:pw@127.0.0.1.evil.com/db",
    "postgresql://localhost@evil.com/db",
    "postgresql://u:pw@localhost/db?host=evil.com",
    "postgresql://u:pw@localhost,evil.com/db",
    "not a url",
    "mysql://u:pw@localhost/db",
  ])("refuses %s", (url) => {
    expect(checkDatabaseUrl(url, LOCAL_WINDOWS).ok).toBe(false);
    expect(() => assertSafeDatabaseUrl(url, LOCAL_WINDOWS)).toThrow(DatabaseGuardError);
  });

  it("with no URL, a remote PGHOST or PGHOSTADDR is refused and a local one is allowed", () => {
    expect(checkDatabaseUrl(undefined, { env: { PGHOST: "db.example.com" }, platform: "win32" }).ok).toBe(false);
    expect(checkDatabaseUrl(undefined, { env: { PGHOSTADDR: "10.1.2.3" }, platform: "win32" }).ok).toBe(false);
    expect(checkDatabaseUrl(undefined, { env: { PGHOST: "localhost" }, platform: "win32" }).ok).toBe(true);
    expect(checkDatabaseUrl(undefined, { env: { PGHOST: "db.example.com" }, platform: "linux" }).ok).toBe(false);
    expect(checkDatabaseUrl(undefined, { env: { PGHOST: "db.example.com", RAILWAY_PROJECT_ID: "x" }, platform: "linux" }).ok).toBe(true);
  });

  it("a missing URL is allowed unless the caller requires one", () => {
    expect(checkDatabaseUrl(undefined, LOCAL_WINDOWS)).toEqual({ ok: true, reason: "no-url" });
    expect(checkDatabaseUrl("   ", LOCAL_WINDOWS)).toEqual({ ok: true, reason: "no-url" });
    expect(checkDatabaseUrl(undefined, { ...LOCAL_WINDOWS, requireUrl: true })).toEqual({ ok: false, reason: "missing-url" });
    expect(() => assertSafeDatabaseUrl("", { ...LOCAL_WINDOWS, requireUrl: true })).toThrow(DatabaseGuardError);
  });
});

describe("guard is inactive on Railway's own servers (never stops the live app)", () => {
  it("allows a remote host on Linux with a Railway marker", () => {
    expect(checkDatabaseUrl("postgresql://u:pw@roundhouse.proxy.rlwy.net:12345/railway", RAILWAY_LINUX)).toEqual({
      ok: true,
      reason: "railway-runtime",
    });
  });
  it.each(RAILWAY_MARKERS)("works with only %s set", (marker) => {
    const decision = checkDatabaseUrl("postgresql://u:pw@postgres.railway.internal:5432/railway", {
      env: { [marker]: "value" },
      platform: "linux",
    });
    expect(decision.ok).toBe(true);
  });
  it("does not throw for a missing or odd URL on Railway", () => {
    expect(() => assertSafeDatabaseUrl(undefined, { ...RAILWAY_LINUX, requireUrl: true })).not.toThrow();
    expect(() => assertSafeDatabaseUrl("weird", RAILWAY_LINUX)).not.toThrow();
  });
});

describe("guard stays strict when the Railway markers do not prove we are on Railway", () => {
  const remote = "postgresql://u:pw@roundhouse.proxy.rlwy.net:12345/railway";
  it("Windows with RAILWAY_* variables injected (for example `railway run`) is refused", () => {
    expect(checkDatabaseUrl(remote, { env: { RAILWAY_PROJECT_ID: "abc", RAILWAY_ENVIRONMENT_ID: "def" }, platform: "win32" }).ok).toBe(false);
  });
  it("macOS with markers is refused", () => {
    expect(checkDatabaseUrl(remote, { env: { RAILWAY_PROJECT_ID: "abc" }, platform: "darwin" }).ok).toBe(false);
  });
  it("Linux without markers is refused", () => {
    expect(checkDatabaseUrl(remote, { env: {}, platform: "linux" }).ok).toBe(false);
  });
  it("Linux with blank markers is refused", () => {
    expect(checkDatabaseUrl(remote, { env: { RAILWAY_PROJECT_ID: "" }, platform: "linux" }).ok).toBe(false);
  });
});

describe("error messages never leak the connection details", () => {
  it("does not contain host, user or password", () => {
    const url = "postgresql://topsecretuser:topsecretpw@roundhouse.proxy.rlwy.net:12345/livedb";
    let message = "";
    try {
      assertSafeDatabaseUrl(url, LOCAL_WINDOWS);
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).not.toBe("");
    for (const secret of ["topsecretuser", "topsecretpw", "roundhouse", "rlwy", "12345", "livedb"]) {
      expect(message).not.toContain(secret);
    }
  });
});
