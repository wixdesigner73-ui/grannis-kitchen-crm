"use server";

import { AuthError } from "next-auth";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { signIn, signOut } from "@/auth";
import { loginSchema } from "@/lib/validation";
import { checkLoginAllowed } from "@/lib/login-attempts";
import { clientIpFromHeaders, formatRetryMinutes } from "@/lib/login-throttle";

export type LoginState = { error?: string } | undefined;

export async function login(_state: LoginState, formData: FormData): Promise<LoginState> {
  const parsed = loginSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  });

  if (!parsed.success) {
    return { error: "Enter a valid email and password." };
  }

  try {
    await signIn("credentials", {
      email: parsed.data.email,
      password: parsed.data.password,
      redirectTo: (formData.get("callbackUrl") as string) || "/",
    });
  } catch (error) {
    if (error instanceof AuthError) {
      // The lockout itself is enforced in src/auth.ts. Here we only choose the
      // message: a locked email or address is told to wait; everything else gets
      // the same answer, so nothing reveals whether the account exists.
      const gate = await checkLoginAllowed(parsed.data.email, clientIpFromHeaders(await headers()));
      if (!gate.allowed) {
        const minutes = formatRetryMinutes(gate.retryAfterMs);
        return { error: `Too many failed attempts. Please wait ${minutes} minute${minutes === 1 ? "" : "s"} and try again.` };
      }
      return { error: "Invalid email or password." };
    }
    throw error;
  }
}

export async function logout() {
  await signOut({ redirectTo: "/login" });
  redirect("/login");
}
