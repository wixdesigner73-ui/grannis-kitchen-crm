import { redirect } from "next/navigation";
import { getSession } from "@/lib/dal";
import { homePathFor } from "@/lib/permissions";
import { LoginForm } from "./login-form";
import { getLook } from "@/lib/brand/look";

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

  // T-BRAND: the branded login (both logos). With the New look switch OFF the page below is unchanged.
  if ((await getLook()).on) {
    return (
      <div className="gk-login flex min-h-screen flex-col items-center justify-center px-4 py-10">
        <div className="w-full max-w-sm rounded-2xl bg-white p-8 shadow-2xl">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/gk-logo.png" alt="Grannis Kitchen" className="mx-auto h-24 w-auto" />
          <h1 className="mt-4 text-center text-xl font-semibold text-slate-900">Grannis Kitchen CRM</h1>
          <p className="mt-1 text-center text-sm text-slate-600">Sign in to your account.</p>
          {changed === "1" && <p className="mt-3 text-sm text-green-700">Your password was changed. Please sign in with the new password.</p>}
          <LoginForm callbackUrl={callbackUrl} />
        </div>
        <p className="mt-6 flex items-center gap-2 text-xs" style={{ color: "var(--chrome-muted)" }}>
          Powered by
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/zcorebit-logo.png" alt="Zcorebit" className="h-6 w-auto rounded bg-white px-1.5" />
        </p>
      </div>
    );
  }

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
