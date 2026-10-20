import { requirePermission } from "@/lib/dal";
import { AppShell } from "@/components/app-shell";

// The WhatsApp operator's area (the Owner and the Manager may look too).
export default async function WhatsAppLayout({ children }: { children: React.ReactNode }) {
  const session = await requirePermission("whatsapp.dashboard");

  return (
    <AppShell role={session.user.role} name={session.user.name ?? session.user.email!}>
      {children}
    </AppShell>
  );
}
