import { requireRole } from "@/lib/dal";
import { AppShell } from "@/components/app-shell";

export default async function AgentLayout({ children }: { children: React.ReactNode }) {
  const session = await requireRole("AGENT", "ADMIN");

  return (
    <AppShell role={session.user.role} name={session.user.name ?? session.user.email!}>
      {children}
    </AppShell>
  );
}
