// Security headers sent on every response (docs/PLAN.md, T3). Built here so the
// list is tested; next.config.ts applies it.
//
// The Content-Security-Policy is sent in REPORT-ONLY mode: browsers report what
// it would block (to /api/csp-report) but block nothing, so it cannot break a
// page. Enforcing it (with nonces, per the Next.js CSP guide) is a later step.

export type HeaderPair = { key: string; value: string };

export function buildContentSecurityPolicy(options: { isProduction: boolean }): string {
  const scriptExtra = options.isProduction ? "" : " 'unsafe-eval'"; // the dev server needs it
  const connectExtra = options.isProduction ? "" : " ws: wss:"; // hot reload
  return [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline'${scriptExtra}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src 'self'${connectExtra}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "report-uri /api/csp-report",
  ].join("; ");
}

export function buildSecurityHeaders(options: { isProduction: boolean }): HeaderPair[] {
  const headers: HeaderPair[] = [
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "X-Frame-Options", value: "DENY" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
    { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
    { key: "Content-Security-Policy-Report-Only", value: buildContentSecurityPolicy(options) },
  ];
  // HSTS only where the site is served over HTTPS. No includeSubDomains, so no other
  // site on the same domain is affected.
  if (options.isProduction) {
    headers.push({ key: "Strict-Transport-Security", value: "max-age=15552000" });
  }
  return headers;
}

// A one-line, safe summary of a CSP violation report: the rule that was broken and
// only the ORIGIN of what was blocked (never a full URL, which could hold a token).
export function summarizeCspReport(body: unknown): string | null {
  if (typeof body !== "object" || body === null) return null;
  const record = body as Record<string, unknown>;
  const report = (record["csp-report"] ?? (Array.isArray(record) ? record[0] : record)) as Record<string, unknown> | undefined;
  const inner = report && typeof report === "object" ? ((report.body as Record<string, unknown> | undefined) ?? report) : undefined;
  if (!inner) return null;

  const directive = String(inner["violated-directive"] ?? inner["effectiveDirective"] ?? inner["effective-directive"] ?? "").slice(0, 60);
  if (!directive) return null;
  const blockedRaw = String(inner["blocked-uri"] ?? inner["blockedURL"] ?? inner["blockedURI"] ?? "").slice(0, 300);
  let blocked = blockedRaw;
  try {
    const url = new URL(blockedRaw);
    blocked = url.origin === "null" ? url.protocol : url.origin;
  } catch {
    // keywords such as "inline", "eval" or "data" are kept as they are
  }
  return `${directive} blocked ${blocked || "(unknown)"}`;
}
