import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import { prisma } from "@/lib/prisma";
import { loginSchema } from "@/lib/validation";
import { verifyPasswordEqualTime } from "@/lib/password";
import { checkLoginAllowed, clearLoginFailures, recordLoginFailure } from "@/lib/login-attempts";
import { clientIpFromHeaders } from "@/lib/login-throttle";

export const { handlers, auth, signIn, signOut } = NextAuth({
  session: { strategy: "jwt" },
  pages: { signIn: "/login" },
  providers: [
    Credentials({
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
      },
      // The lockout and the equal-time password check live HERE (not only in the
      // login form's action) because the Auth.js endpoint can be called directly.
      async authorize(credentials, request) {
        const parsed = loginSchema.safeParse(credentials);
        if (!parsed.success) return null;

        const email = parsed.data.email;
        const ip = clientIpFromHeaders(request.headers);

        // A locked email or address gets the same answer as a wrong password,
        // without doing any password work or touching the counters.
        const gate = await checkLoginAllowed(email, ip);
        if (!gate.allowed) return null;

        const user = await prisma.user.findUnique({ where: { email } });
        const allowed = user && !(user.agentStatus === "INACTIVE");

        // Always one bcrypt comparison, even when the user is missing or inactive,
        // so the response time does not reveal which emails exist.
        const passwordValid = await verifyPasswordEqualTime(parsed.data.password, allowed ? user.passwordHash : null);
        if (!allowed || !passwordValid) {
          await recordLoginFailure(email, ip, user?.id ?? null);
          return null;
        }

        await clearLoginFailures(email);
        await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });

        return { id: user.id, name: user.name, email: user.email, role: user.role, sessionVersion: user.sessionVersion };
      },
    }),
  ],
  callbacks: {
    jwt({ token, user }) {
      if (user) {
        token.id = user.id!;
        token.role = user.role;
        token.sv = user.sessionVersion;
      }
      return token;
    },
    session({ session, token }) {
      session.user.id = token.id;
      session.user.role = token.role;
      session.user.sessionVersion = token.sv ?? 0; // sessions from before T3 have no version: 0
      return session;
    },
  },
});
