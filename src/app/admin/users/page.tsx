import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/dal";
import { ROLE_LABELS, canManageUser, creatableRoles, effectiveRole } from "@/lib/permissions";
import { formatKarachi } from "@/lib/time";
import { AddUserForm, UserStatusButton } from "@/components/user-management";
import { ResetPasswordButton } from "@/components/agent-management";

// People who can sign in. The Owner creates Managers, Agents and WhatsApp operators;
// a Manager creates Agents and WhatsApp operators. Nobody is deleted from here.
export default async function UsersPage() {
  const session = await requirePermission("users.view");
  const actorRole = session.user.effectiveRole;

  const users = await prisma.user.findMany({
    orderBy: [{ role: "asc" }, { name: "asc" }],
    select: { id: true, name: true, email: true, role: true, agentStatus: true, lastLoginAt: true, mustChangePassword: true },
  });
  const roleOptions = creatableRoles(actorRole).map((role) => ({ value: role, label: ROLE_LABELS[role] }));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900 dark:text-slate-100">Users</h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
          People who can sign in. Deactivating someone signs them out at once and keeps all their history.
        </p>
      </div>

      {roleOptions.length > 0 && <AddUserForm roles={roleOptions} />}

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-700 dark:bg-slate-800">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-300">
            <tr>
              <th className="px-4 py-2 font-medium">Name</th>
              <th className="px-4 py-2 font-medium">Email</th>
              <th className="px-4 py-2 font-medium">Role</th>
              <th className="px-4 py-2 font-medium">Status</th>
              <th className="px-4 py-2 font-medium">Last sign-in (Karachi)</th>
              <th className="px-4 py-2 font-medium">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
            {users.map((user) => {
              const manageable = user.id !== session.user.id && canManageUser(actorRole, user.role);
              return (
                <tr key={user.id}>
                  <td className="px-4 py-2 text-slate-900 dark:text-slate-100">{user.name}</td>
                  <td className="px-4 py-2 text-slate-600 dark:text-slate-300">{user.email}</td>
                  <td className="px-4 py-2 text-slate-600 dark:text-slate-300">{ROLE_LABELS[effectiveRole(user.role)]}</td>
                  <td className="px-4 py-2 text-slate-600 dark:text-slate-300">
                    {user.agentStatus === "ACTIVE" ? "Active" : "Deactivated"}
                    {user.mustChangePassword ? " · must change password" : ""}
                  </td>
                  <td className="px-4 py-2 text-slate-600 dark:text-slate-300">{user.lastLoginAt ? formatKarachi(user.lastLoginAt) : "Never"}</td>
                  <td className="px-4 py-2">
                    {manageable ? (
                      <div className="flex flex-wrap items-center gap-3">
                        <UserStatusButton userId={user.id} status={user.agentStatus} userName={user.name} />
                        <ResetPasswordButton userId={user.id} userName={user.name} />
                      </div>
                    ) : (
                      <span className="text-xs text-slate-500 dark:text-slate-400">—</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
