import { auth } from "@/auth";
import { routeDecision } from "@/lib/permissions";

// Optimistic route protection only (reads the JWT session cookie). Real
// authorization happens server-side in each protected layout/page/action —
// see the note in `docs/app/guides/authentication.md`: Proxy must never be
// the only line of defense.
//
// The login page is deliberately left alone here: whether someone who looks
// signed in should skip it is decided by the page itself, which checks the
// session against the database. Redirecting from here would loop forever for a
// cookie that is still present but has been revoked (see src/lib/dal.ts).
//
// Which role may open which area is the pure rule in src/lib/permissions.ts
// (routeDecision), shared with the tests. The role in the cookie can be stale;
// the layouts re-check against the database.
export default auth((req) => {
  const { pathname } = req.nextUrl;
  const session = req.auth;

  if (pathname === "/login") return;

  if (!session) {
    const loginUrl = new URL("/login", req.nextUrl);
    loginUrl.searchParams.set("callbackUrl", pathname);
    return Response.redirect(loginUrl);
  }

  const decision = routeDecision(session.user.role, pathname);
  if ("redirect" in decision) {
    return Response.redirect(new URL(decision.redirect, req.nextUrl));
  }
});

export const config = {
  // brand/ : only the logo image files directly inside /brand/ (the login page shows them to someone who is not signed in).
  // Anything else under /brand, or a different file type, still goes through the proxy. src/lib/proxy-matcher.test.ts checks this.
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico|brand/[\\w-]+\\.png$|brand/[\\w-]+\\.svg$|brand/[\\w-]+\\.jpg$|brand/[\\w-]+\\.webp$).*)"],
};
