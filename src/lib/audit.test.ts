import { describe, expect, it, vi } from "vitest";
import { OWNER_ONLY_AUDIT_ACTIONS, buildAuditData, isOwnerOnlyAuditAction, redactSecrets, writeAudit } from "@/lib/audit";

describe("redactSecrets", () => {
  it("replaces secret-looking fields at any depth", () => {
    expect(
      redactSecrets({
        name: "Sara",
        password: "hunter2",
        nested: { token: "abc", passwordHash: "x", apiKey: "k", API_KEY: "k2", cookie: "c", Authorization: "Bearer z", keep: 1 },
        list: [{ secret: "s", ok: true }],
      })
    ).toEqual({
      name: "Sara",
      password: "[redacted]",
      nested: { token: "[redacted]", passwordHash: "[redacted]", apiKey: "[redacted]", API_KEY: "[redacted]", cookie: "[redacted]", Authorization: "[redacted]", keep: 1 },
      list: [{ secret: "[redacted]", ok: true }],
    });
  });

  it("keeps ordinary values, turns dates into text and cuts very long text", () => {
    expect(redactSecrets({ when: new Date("2026-10-19T10:00:00Z"), n: 5, b: false, nothing: null })).toEqual({
      when: "2026-10-19T10:00:00.000Z",
      n: 5,
      b: false,
      nothing: null,
    });
    const long = redactSecrets("x".repeat(3000)) as string;
    expect(long.length).toBe(2001);
    expect(long.endsWith("…")).toBe(true);
  });

  it("drops things that are not data and stops at a safe depth", () => {
    expect(redactSecrets({ f: () => 1, s: Symbol("x"), u: undefined, ok: 1 })).toEqual({ ok: 1 });
    let deep: Record<string, unknown> = { end: 1 };
    for (let i = 0; i < 10; i++) deep = { child: deep };
    expect(JSON.stringify(redactSecrets(deep))).toContain("[too deep]");
  });

  it("handles non-finite numbers and circular-free arrays", () => {
    expect(redactSecrets({ a: Number.NaN, b: Infinity })).toEqual({ a: "NaN", b: "Infinity" });
    expect(redactSecrets([1, "two", null])).toEqual([1, "two", null]);
  });
});

describe("buildAuditData", () => {
  it("builds a complete row with old and new values", () => {
    const data = buildAuditData({
      actorId: "u1",
      action: "SETTING_CHANGED",
      targetType: "Setting",
      targetId: "REPLACEMENT_LIMIT",
      before: { value: 250 },
      after: { value: 300 },
    });
    expect(data).toEqual({
      actorId: "u1",
      action: "SETTING_CHANGED",
      targetType: "Setting",
      targetId: "REPLACEMENT_LIMIT",
      before: { value: 250 },
      after: { value: 300 },
      metadata: undefined,
      ip: null,
    });
  });

  it("allows an event with no signed-in user and no target", () => {
    const data = buildAuditData({ actorId: null, action: "LOGIN_LOCKED", targetType: "User", ip: "abcd1234abcd1234" });
    expect(data.actorId).toBeNull();
    expect(data.targetId).toBeNull();
    expect(data.ip).toBe("abcd1234abcd1234");
  });

  it("never stores a password or token, even if a caller passes one by mistake", () => {
    const data = buildAuditData({
      actorId: "u1",
      action: "USER_CREATED",
      targetType: "User",
      metadata: { name: "Sara", password: "plain", token: "t" },
      after: { role: "AGENT", passwordHash: "$2a$12$..." },
    });
    expect(JSON.stringify(data)).not.toContain("plain");
    expect(JSON.stringify(data)).not.toContain("$2a$");
    expect(data.metadata).toEqual({ name: "Sara", password: "[redacted]", token: "[redacted]" });
  });

  it("an old or new value of null is kept out rather than stored as JSON null", () => {
    const data = buildAuditData({ actorId: "u1", action: "X", targetType: "Y", before: null, after: undefined });
    expect(data.before).toBeUndefined();
    expect(data.after).toBeUndefined();
  });
});

describe("Owner-only audit actions", () => {
  it("costs and switches are Owner-only entries; ordinary changes are not", () => {
    expect(isOwnerOnlyAuditAction("COST_SETTING_CHANGED")).toBe(true);
    expect(isOwnerOnlyAuditAction("SWITCH_CHANGED")).toBe(true);
    expect(isOwnerOnlyAuditAction("SETTING_CHANGED")).toBe(false);
    expect(isOwnerOnlyAuditAction("STOP_CLEARED")).toBe(false);
    expect([...OWNER_ONLY_AUDIT_ACTIONS].sort()).toEqual(["COST_SETTING_CHANGED", "SWITCH_CHANGED"]);
  });
});

describe("writeAudit", () => {
  it("writes through the given client (so it can run inside a transaction)", async () => {
    const create = vi.fn().mockResolvedValue({});
    await writeAudit({ auditLog: { create } }, { actorId: "u1", action: "A", targetType: "T", targetId: "1", after: { x: 1 } });
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0][0]).toEqual({
      data: { actorId: "u1", action: "A", targetType: "T", targetId: "1", before: undefined, after: { x: 1 }, metadata: undefined, ip: null },
    });
  });
});
