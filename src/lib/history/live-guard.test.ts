import { describe, expect, it } from "vitest";
import { checkRun, confirmPhrase, hostOfUrl, makeReceipt, type GuardInput } from "@/lib/history/live-guard";

const now = new Date("2026-11-12T12:00:00Z");
const LIVE = "postgresql://u:p@host.proxy.rlwy.net:5432/db";
const receipt = makeReceipt({ host: "host.proxy.rlwy.net", fileSha256s: ["a", "b"], planHash: "p1", migrations: 18, now: new Date("2026-11-12T10:00:00Z") });
const base: GuardInput = {
  mode: "apply", databaseUrl: LIVE, expectHost: "host.proxy.rlwy.net", receipt, confirm: confirmPhrase("host.proxy.rlwy.net", receipt.id),
  backup: { createdUtc: "2026-11-12T11:00:00Z", rowCounts: { Customer: 1000, Order: 5000 } }, fileSha256s: ["b", "a"], planHash: "p1",
  liveCounts: { Customer: 1005, Order: 5010 }, unconfirmedAgentNames: 0, now,
};
const reasons = (o: Partial<GuardInput>) => { const r = checkRun({ ...base, ...o }); return r.ok ? [] : r.reasons; };

describe("live guard", () => {
  it("never prints or needs a secret: only the host is read", () => {
    expect(hostOfUrl(LIVE)).toBe("host.proxy.rlwy.net");
    expect(hostOfUrl("not a url")).toBeNull();
  });
  it("a local database needs none of it", () => {
    expect(checkRun({ ...base, databaseUrl: "postgresql://u:p@localhost:5432/gk_live_history", expectHost: null, receipt: null, backup: null })).toEqual({ ok: true, local: true });
  });
  it("a fully prepared live apply passes", () => {
    expect(checkRun(base)).toEqual({ ok: true, local: false });
  });
  it("the host you typed must be the host in the address", () => {
    expect(reasons({ expectHost: "other.example.com" }).join(" ")).toMatch(/not the host you typed/);
    expect(reasons({ expectHost: null }).join(" ")).toMatch(/needs --expect-host/);
  });
  it("a dry run needs only the host check, an apply needs the receipt", () => {
    expect(checkRun({ ...base, mode: "dry-run", receipt: null, backup: null, confirm: null })).toEqual({ ok: true, local: false });
    expect(reasons({ receipt: null }).join(" ")).toMatch(/No dry-run receipt/);
  });
  it("the receipt must be fresh, for this host, for these files and for this plan", () => {
    expect(reasons({ now: new Date("2026-11-14T12:00:00Z") }).join(" ")).toMatch(/older than 24 hours/);
    expect(reasons({ receipt: { ...receipt, host: "x.example.com" } }).join(" ")).toMatch(/different host/);
    expect(reasons({ fileSha256s: ["a", "c"] }).join(" ")).toMatch(/not the ones the dry run saw/);
    expect(reasons({ planHash: "p2" }).join(" ")).toMatch(/plan changed/);
  });
  it("the typed confirmation must be exact", () => {
    expect(reasons({ confirm: "yes" }).join(" ")).toMatch(/confirmation text is wrong/);
    expect(reasons({ confirm: confirmPhrase("host.proxy.rlwy.net", "other") }).join(" ")).toMatch(/confirmation text is wrong/);
  });
  it("a fresh backup of this database is mandatory", () => {
    expect(reasons({ backup: null }).join(" ")).toMatch(/No backup manifest/);
    expect(reasons({ backup: { createdUtc: "2026-11-12T07:00:00Z", rowCounts: { Customer: 1000, Order: 5000 } } }).join(" ")).toMatch(/backup is older than 3 hours/);
    expect(reasons({ liveCounts: { Customer: 1500, Order: 5010 } }).join(" ")).toMatch(/Customer count differs/);
  });
  it("every agent name must be confirmed", () => {
    expect(reasons({ unconfirmedAgentNames: 2 }).join(" ")).toMatch(/2 call-agent name/);
  });
});
