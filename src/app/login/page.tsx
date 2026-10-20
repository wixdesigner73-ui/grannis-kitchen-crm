import { redirect } from "next/navigation";
import { getSession } from "@/lib/dal";
import { homePathFor } from "@/lib/permissions";
import { LoginForm } from "./login-form";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ callbackUrl?: string; changed?: string }>;
}) {
  // Someone who is already signed in (with a session that is still valid) goes
  // straight to their area. A revoked or expired session just sees the form.
  const session = await getSession();
  if (session) {
    redirect(homePathFor(session.user.effectiveRole));
  }

  const { callbackUrl, changed } = await searchParams;

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 dark:bg-slate-900 px-4">
      <div className="w-full max-w-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-8 shadow-sm">
        <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">Grannis Kitchen CRM</h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">Sign in to your account.</p>
        {changed === "1" && (
          <p className="mt-3 text-sm text-green-700 dark:text-green-400">Your password was changed. Please sign in with the new password.</p>
        )}
        <LoginForm callbackUrl={callbackUrl} />
      </div>
    </div>
  );
}
