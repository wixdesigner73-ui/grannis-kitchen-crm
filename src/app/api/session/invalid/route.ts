import { signOut } from "@/auth";

// Where a session that is no longer valid (user deactivated or deleted, password
// changed or reset) is sent. It clears the old session cookie and goes to the
// login page. Without it the cookie would still look signed-in to the proxy.
export const dynamic = "force-dynamic";

export async function GET() {
  await signOut({ redirectTo: "/login" });
}
