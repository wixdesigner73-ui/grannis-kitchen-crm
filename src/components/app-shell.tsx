import Link from "next/link";
import { logout } from "@/lib/actions/auth";
import { ThemeToggle } from "@/components/theme-toggle";
import { ROLE_LABELS, effectiveRole, type EffectiveRole } from "@/lib/permissions";
import type { Role } from "@/generated/prisma/enums";

const OWNER_LINKS = [
  { href: "/admin", label: "Dashboard" },
  { href: "/admin/customers", label: "Customers" },
  { href: "/admin/assignments", label: "Assignments" },
  { href: "/admin/agents", label: "Team Analytics" },
  { href: "/admin/users", label: "Users" },
  { href: "/admin/business-settings", label: "Business settings" },
  { href: "/admin/products", label: "Products" },
  { href: "/admin/campaigns", label: "Campaigns" },
  { href: "/admin/reports", label: "Reports" },
  { href: "/admin/reports/calls", label: "Call Activity" },
  { href: "/admin/settings", label: "Settings" },
];

// What a Manager can open today. It grows as the Manager's screens are built
// (uploads, Stop list, calendar ...); the existing screens above stay Owner-only until T4b.
const MANAGER_LINKS = [
  { href: "/admin", label: "Home" },
  { href: "/admin/users", label: "Users" },
  { href: "/admin/business-settings", label: "Business settings" },
];

const AGENT_LINKS = [
  { href: "/agent", label: "My Queue" },
  { href: "/agent/callbacks", label: "Callbacks" },
  { href: "/agent/analytics", label: "My Analytics" },
];

const WHATSAPP_LINKS = [{ href: "/whatsapp", label: "WhatsApp" }];

const LINKS: Record<EffectiveRole, { href: string; label: string }[]> = {
  OWNER: OWNER_LINKS,
  MANAGER: MANAGER_LINKS,
  AGENT: AGENT_LINKS,
  WHATSAPP_OPERATOR: WHATSAPP_LINKS,
};

export function AppShell({
  role,
  name,
  children,
}: {
  role: Role;
  name: string;
  children: React.ReactNode;
}) {
  const effective = effectiveRole(role);
  const links = LINKS[effective];

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-900">
      <header className="border-b border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
          <div className="flex items-center gap-8">
            <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">Grannis Kitchen CRM</span>
            <nav className="flex gap-4">
              {links.map((link) => (
                <Link
                  key={link.href}
                  href={link.href}
                  className="text-sm text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100"
                >
                  {link.label}
                </Link>
              ))}
            </nav>
          </div>
          <div className="flex items-center gap-4">
            <ThemeToggle />
            <span className="text-sm text-slate-600 dark:text-slate-300">
              {name} · {ROLE_LABELS[effective]}
            </span>
            <Link href="/account/password" className="text-sm text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100">
              Change password
            </Link>
            <form action={logout}>
              <button type="submit" className="text-sm text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100">
                Sign out
              </button>
            </form>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-6 py-8">{children}</main>
    </div>
  );
}
