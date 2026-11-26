import Link from "next/link";
import { logout } from "@/lib/actions/auth";
import { ThemeToggle } from "@/components/theme-toggle";
import { ShellOffset } from "@/components/shell-offset";
import { NavMenu } from "@/components/nav-menu";
import { buildNav } from "@/lib/nav-groups";
import { getLook } from "@/lib/brand/look";
import { ROLE_LABELS, effectiveRole, type EffectiveRole } from "@/lib/permissions";
import type { Role } from "@/generated/prisma/enums";

const OWNER_LINKS = [
  { href: "/admin", label: "Dashboard" },
  { href: "/admin/customers", label: "Customers" },
  { href: "/admin/assignments", label: "Assignments" },
  { href: "/admin/agents", label: "Team Analytics" },
  { href: "/admin/callbacks", label: "Callbacks" },
  { href: "/admin/blacklist", label: "Blacklisted" },
  { href: "/admin/sales", label: "Record a sale" },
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
  { href: "/admin", label: "Dashboard" },
  { href: "/admin/assignments", label: "Assignments" },
  { href: "/admin/callbacks", label: "Callbacks" },
  { href: "/admin/blacklist", label: "Blacklisted" },
  { href: "/admin/sales", label: "Record a sale" },
  { href: "/admin/reports/calls", label: "Call Activity" },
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

// The etaps uploads screen exists only while the ledger switch is ON (src/app/admin/layout.tsx passes that in).
const UPLOADS_LINK = { href: "/admin/uploads", label: "Uploads" };
// The disposition rules screen is always there for the Owner and the Manager (the Owner turns the new rules on from it);
// the Stop list exists only while the rules are ON.
const RULES_LINK = { href: "/admin/disposition-rules", label: "Disposition rules" };
const STOP_LIST_LINK = { href: "/admin/stop-list", label: "Stop list" };
const ELIGIBILITY_LINK = { href: "/admin/eligibility", label: "Who may be contacted" };
// The operator's file area, and its setup (layout, calendar, regular-customer lists), which must work before the switch is ON.
const WHATSAPP_FILE_LINK = { href: "/whatsapp", label: "WhatsApp file" };
const WHATSAPP_SETUP_LINK = { href: "/admin/whatsapp", label: "WhatsApp setup" };
// T-HISTORY: who each name in the old call log is (Owner and Manager; always there, it is needed before the import).
const CALL_AGENTS_LINK = { href: "/admin/call-agents", label: "Call agent names" };

export async function AppShell({
  role,
  name,
  showUploads = false,
  showStopList = false,
  children,
}: {
  role: Role;
  name: string;
  showUploads?: boolean;
  showStopList?: boolean;
  children: React.ReactNode;
}) {
  const effective = effectiveRole(role);
  const isStaff = effective === "OWNER" || effective === "MANAGER";
  const links = isStaff ? [...LINKS[effective], RULES_LINK, ELIGIBILITY_LINK, WHATSAPP_FILE_LINK, WHATSAPP_SETUP_LINK, CALL_AGENTS_LINK, ...(showStopList ? [STOP_LIST_LINK] : []), ...(showUploads ? [UPLOADS_LINK] : [])] : LINKS[effective];

  // T-BRAND: the new look is a dark bar with the logos and grouped menus; the same links, the same pages.
  if ((await getLook()).on) {
    return (
      <div className="gk-shell min-h-screen">
        <header id="app-header" className="gk-bar sticky top-0 z-30">
          <ShellOffset targetId="app-header" />
          <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-4 gap-y-2 px-6 py-2.5">
            <Link href={isStaff ? "/admin" : "/agent"} className="flex items-center gap-3" aria-label="Grannis Kitchen CRM home">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/brand/gk-logo.png" alt="Grannis Kitchen" className="h-9 w-auto rounded-md bg-white px-1.5 py-0.5" />
              <span className="sr-only">Grannis Kitchen CRM</span>
            </Link>
            <NavMenu items={buildNav(links)} />
            <div className="ml-auto flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
              <ThemeToggle />
              <span className="gk-bar-muted">
                {name} · {ROLE_LABELS[effective]}
              </span>
              <Link href="/account/password" className="gk-bar-link">
                Change password
              </Link>
              <form action={logout}>
                <button type="submit" className="gk-bar-link">
                  Sign out
                </button>
              </form>
              <span className="gk-bar-muted flex items-center gap-2 border-l border-[var(--chrome-line)] pl-4 text-xs">
                Powered by
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/brand/zcorebit-logo.png" alt="Zcorebit" className="h-5 w-auto rounded bg-white px-1" />
              </span>
            </div>
          </div>
        </header>
        <main className="mx-auto max-w-6xl px-6 py-8">{children}</main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-900">
      {/* The menu bar stays at the top while the page scrolls; table headings stick just below it (globals.css). */}
      <header id="app-header" className="sticky top-0 z-30 border-b border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800">
        <ShellOffset targetId="app-header" />
        <div className="mx-auto max-w-6xl px-6 py-2">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
            <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">Grannis Kitchen CRM</span>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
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
          <nav className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5">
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
      </header>
      <main className="mx-auto max-w-6xl px-6 py-8">{children}</main>
    </div>
  );
}
