import { requirePermission } from "@/lib/dal";
import { AppShell } from "@/components/app-shell";

// The Owner and the Manager work in this area. What each may open is decided per
// page: the screens that existed before the four roles call
// requirePermission("legacyAdmin.area") (Owner only); the Manager's own screens call
// the permission they need. A test (src/lib/guards.test.ts) fails if a page has none.
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const session = await requirePermission("admin.area");

  return (
    <AppShell role={session.user.role} name={session.user.name ?? session.user.email!}>
      {children}
    </AppShell>
  );
}
