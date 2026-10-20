import { requireSession } from "@/lib/dal";
import { AppShell } from "@/components/app-shell";
import { ChangePasswordForm } from "@/components/change-password-form";

// Open to every signed-in user, also while a password change is required
// (that is the only page such a user can use).
export default async function ChangePasswordPage() {
  const session = await requireSession({ allowPasswordChange: true });

  return (
    <AppShell role={session.user.role} name={session.user.name ?? session.user.email!}>
      <div className="space-y-4">
        <h1 className="text-2xl font-semibold text-slate-900 dark:text-slate-100">Change password</h1>
        {session.user.mustChangePassword && (
          <p className="max-w-md rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-600 dark:bg-amber-950 dark:text-amber-100">
            You must choose a new password before you can continue.
          </p>
        )}
        <ChangePasswordForm />
        <p className="max-w-md text-xs text-slate-600 dark:text-slate-300">
          After you save, you will be signed out and can sign in again with the new password.
        </p>
      </div>
    </AppShell>
  );
}
