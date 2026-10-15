import { auth } from "@/auth";

// Optimistic route protection only (reads the JWT session cookie). Real
// authorization happens server-side in each protected layout/page/action —
// see the note in `docs/app/guides/authentication.md`: Proxy must never be
// the only line of defense.
export default auth((req) => {
  const { pathname } = req.nextUrl;
  const session = req.auth;

  if (pathname === "/login") {
    if (session) {
      const destination = session.user.role === "ADMIN" ? "/admin" : "/agent";
      return Response.redirect(new URL(destination, req.nextUrl));
    }
    return;
  }

  if (!session) {
    const loginUrl = new URL("/login", req.nextUrl);
    loginUrl.searchParams.set("callbackUrl", pathname);
    return Response.redirect(loginUrl);
  }

  if (pathname.startsWith("/admin") && session.user.role !== "ADMIN") {
    return Response.redirect(new URL("/agent", req.nextUrl));
  }
});

export const config = {
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico).*)"],
};
