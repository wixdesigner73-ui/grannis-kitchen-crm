import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// The proxy (src/proxy.ts) is the first line of the login check: every request it matches without a session is sent to /login.
// So the matcher must leave out only what is public on purpose. T-BRAND added /brand/ (the logos, which the login page itself shows
// to someone who is not signed in). These tests fail if that exclusion ever grows, and prove every page still goes through the proxy.

const ROOT = process.cwd();
const PROXY = readFileSync(path.join(ROOT, "src/proxy.ts"), "utf8");

// The matcher string exactly as written in the file, turned into the regular expression Next.js applies to the request path.
function matcherRegex(): RegExp {
  const m = /matcher:\s*\[\s*"((?:[^"\\]|\\.)*)"\s*\]/.exec(PROXY);
  if (!m) throw new Error("could not find the matcher in src/proxy.ts (a single string in an array)");
  const source = JSON.parse(`"${m[1]}"`) as string; // undo the string escaping, as TypeScript does
  return new RegExp(`^${source}$`);
}
const runsProxy = (pathname: string) => matcherRegex().test(pathname);

describe("the proxy matcher leaves out only API routes, build assets, the favicon and the /brand/ logo images", () => {
  it.each([
    "/api/health",
    "/api/assignments/export",
    "/_next/static/chunks/app.js",
    "/_next/image",
    "/favicon.ico",
    "/brand/gk-logo.png",
    "/brand/zcorebit-logo.png",
    "/brand/logo-2.svg",
    "/brand/photo.webp",
    "/brand/photo.jpg",
  ])("%s is not run through the proxy", (p) => {
    expect(runsProxy(p)).toBe(false);
  });

  it.each([
    "/",
    "/login",
    "/admin",
    "/admin/users",
    "/admin/settings",
    "/agent",
    "/agent/customers/abc",
    "/whatsapp",
    "/account/password",
    // near misses of the /brand/ exclusion: all still need a login
    "/brand",
    "/brand/",
    "/brand/index.html",
    "/brand/page.png/extra",
    "/brand/sub/secret.png",
    "/brand/.png",
    "/brand/x.png.html",
    "/brandx/gk-logo.png",
    "/admin/brand/gk-logo.png",
    "/Brand/gk-logo.png",
  ])("%s still goes through the proxy", (p) => {
    expect(runsProxy(p)).toBe(true);
  });
});

describe("every page still requires a login", () => {
  // The URL of every page.tsx under src/app, with route groups removed and [id] kept as a placeholder.
  function pages(dir: string, base = ""): string[] {
    const out: string[] = [];
    for (const entry of readdirSync(dir)) {
      const full = path.join(dir, entry);
      if (statSync(full).isDirectory()) {
        const seg = /^\(.*\)$/.test(entry) ? "" : `/${entry}`;
        out.push(...pages(full, base + seg));
      } else if (entry === "page.tsx") {
        out.push(base === "" ? "/" : base);
      }
    }
    return out;
  }
  const allPages = pages(path.join(ROOT, "src/app"));

  it("finds the pages", () => expect(allPages.length).toBeGreaterThanOrEqual(35));

  it("every page is matched by the proxy (nothing is excluded by accident)", () => {
    const concrete = allPages.map((p) => p.replace(/\[[^\]]+\]/g, "abc123"));
    expect(concrete.filter((p) => !runsProxy(p))).toEqual([]);
  });

  it("no page lives under a name the matcher skips (api, _next, brand/, favicon.ico)", () => {
    expect(allPages.filter((p) => /^\/(api|_next|favicon\.ico)/.test(p) || p.startsWith("/brand/"))).toEqual([]);
  });

  it("the proxy lets only /login through without a session", () => {
    // the body must contain exactly one early return for a path, and it is /login; everything else without a session is redirected
    expect([...PROXY.matchAll(/pathname === "([^"]+)"/g)].map((m) => m[1])).toEqual(["/login"]);
    expect(PROXY).toMatch(/if \(!session\) \{[\s\S]*Response\.redirect\(loginUrl\)/);
  });

  it("outside the proxy, the layouts and pages check the session on the server too", () => {
    const SRC = path.join(ROOT, "src/app");
    const guard = /\b(requireRole|requireSession|requirePermission)\(/;
    for (const f of ["admin/layout.tsx", "agent/layout.tsx", "whatsapp/layout.tsx", "account/password/page.tsx"]) {
      expect(readFileSync(path.join(SRC, f), "utf8"), f).toMatch(guard);
    }
  });
});

describe("/brand/ holds only images", () => {
  const dir = path.join(ROOT, "public/brand");
  it("has no file the exclusion could serve that is not a plain image", () => {
    expect(existsSync(dir)).toBe(true);
    const files = readdirSync(dir);
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) {
      expect(statSync(path.join(dir, f)).isFile(), f).toBe(true);
      expect(f, f).toMatch(/^[\w-]+\.(png|svg|jpg|webp)$/);
    }
  });
});
