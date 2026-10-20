import { describe, expect, it } from "vitest";
import { buildContentSecurityPolicy, buildSecurityHeaders, summarizeCspReport } from "@/lib/security-headers";

const byKey = (headers: { key: string; value: string }[], key: string) => headers.find((h) => h.key === key)?.value;

describe("buildSecurityHeaders", () => {
  const prod = buildSecurityHeaders({ isProduction: true });
  const dev = buildSecurityHeaders({ isProduction: false });

  it("always sends the basic protections", () => {
    for (const headers of [prod, dev]) {
      expect(byKey(headers, "X-Content-Type-Options")).toBe("nosniff");
      expect(byKey(headers, "X-Frame-Options")).toBe("DENY");
      expect(byKey(headers, "Referrer-Policy")).toBe("strict-origin-when-cross-origin");
      expect(byKey(headers, "Permissions-Policy")).toContain("camera=()");
      expect(byKey(headers, "Cross-Origin-Opener-Policy")).toBe("same-origin");
    }
  });

  it("sends HSTS only in production, without includeSubDomains", () => {
    expect(byKey(prod, "Strict-Transport-Security")).toBe("max-age=15552000");
    expect(byKey(dev, "Strict-Transport-Security")).toBeUndefined();
  });

  it("sends the CSP in report-only mode, never enforced", () => {
    expect(byKey(prod, "Content-Security-Policy-Report-Only")).toBeDefined();
    expect(byKey(prod, "Content-Security-Policy")).toBeUndefined();
  });

  it("never sends a duplicate header", () => {
    expect(new Set(prod.map((h) => h.key)).size).toBe(prod.length);
  });

  it("does not advertise the framework", () => {
    expect(byKey(prod, "X-Powered-By")).toBeUndefined();
  });
});

describe("buildContentSecurityPolicy", () => {
  it("is locked down to this site and reports to /api/csp-report", () => {
    const policy = buildContentSecurityPolicy({ isProduction: true });
    expect(policy).toContain("default-src 'self'");
    expect(policy).toContain("object-src 'none'");
    expect(policy).toContain("base-uri 'self'");
    expect(policy).toContain("form-action 'self'");
    expect(policy).toContain("report-uri /api/csp-report");
    expect(policy).not.toContain("'unsafe-eval'");
    expect(policy).not.toContain("ws:");
  });

  it("allows what the dev server needs only outside production", () => {
    const policy = buildContentSecurityPolicy({ isProduction: false });
    expect(policy).toContain("'unsafe-eval'");
    expect(policy).toContain("ws:");
  });

  it("leaves out frame-ancestors (ignored in report-only mode; X-Frame-Options covers it)", () => {
    expect(buildContentSecurityPolicy({ isProduction: true })).not.toContain("frame-ancestors");
  });
});

describe("summarizeCspReport", () => {
  it("summarises the classic report format and keeps only the origin", () => {
    const body = { "csp-report": { "violated-directive": "script-src-elem", "blocked-uri": "https://evil.example.com/steal.js?token=SECRET" } };
    expect(summarizeCspReport(body)).toBe("script-src-elem blocked https://evil.example.com");
  });

  it("summarises the Reporting API format", () => {
    const body = [{ type: "csp-violation", body: { effectiveDirective: "img-src", blockedURL: "https://cdn.example.com/a.png" } }];
    expect(summarizeCspReport(body)).toBe("img-src blocked https://cdn.example.com");
  });

  it("keeps keywords such as inline and eval", () => {
    expect(summarizeCspReport({ "csp-report": { "violated-directive": "script-src", "blocked-uri": "inline" } })).toBe("script-src blocked inline");
    expect(summarizeCspReport({ "csp-report": { "violated-directive": "script-src", "blocked-uri": "eval" } })).toBe("script-src blocked eval");
  });

  it("never returns a query string, token or path", () => {
    const text = summarizeCspReport({ "csp-report": { "violated-directive": "img-src", "blocked-uri": "https://x.example.com/p?a=1&token=ABC" } });
    expect(text).not.toContain("token");
    expect(text).not.toContain("/p");
  });

  it.each([null, undefined, "text", 5, [], {}, { "csp-report": {} }])("returns null for useless input %j", (body) => {
    expect(summarizeCspReport(body)).toBeNull();
  });
});
