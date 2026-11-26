// T-BRAND: the top bar's ~20 links grouped into a few menus (new look only). Same pages, same permissions: this only decides
// where a link is shown. A link that is not listed here would be hidden, so a test (nav-groups.test.ts) fails if app-shell.tsx
// has a link without a group.

export type NavLink = { href: string; label: string };
export type NavItem = { kind: "link"; link: NavLink } | { kind: "group"; label: string; links: NavLink[] };

export const GROUP_ORDER = ["Sales", "Calls", "Customers", "Data", "Settings"] as const;
export type GroupName = (typeof GROUP_ORDER)[number];

export const GROUP_OF: Record<string, GroupName> = {
  "/admin/sales": "Sales",
  "/admin/products": "Sales",
  "/admin/campaigns": "Sales",
  "/admin/reports": "Sales",

  "/admin/assignments": "Calls",
  "/admin/agents": "Calls",
  "/admin/callbacks": "Calls",
  "/admin/reports/calls": "Calls",
  "/whatsapp": "Calls",

  "/admin/customers": "Customers",
  "/admin/blacklist": "Customers",
  "/admin/stop-list": "Customers",
  "/admin/eligibility": "Customers",

  "/admin/uploads": "Data",
  "/admin/call-agents": "Data",
  "/admin/whatsapp": "Data",

  "/admin/settings": "Settings",
  "/admin/business-settings": "Settings",
  "/admin/disposition-rules": "Settings",
  "/admin/users": "Settings",
};

// Top-level links that stay outside the menus.
const STANDALONE = new Set(["/admin", "/agent", "/agent/callbacks", "/agent/analytics"]);

// Builds the bar: standalone links first (Dashboard / My Queue ...), then each non-empty group in a fixed order.
// Order inside a group follows the order the links arrive in. A link with no group is kept as a standalone link, never dropped.
export function buildNav(links: NavLink[]): NavItem[] {
  const items: NavItem[] = [];
  const groups = new Map<GroupName, NavLink[]>();
  for (const link of links) {
    const g = GROUP_OF[link.href];
    if (g && !STANDALONE.has(link.href)) {
      groups.set(g, [...(groups.get(g) ?? []), link]);
    } else {
      items.push({ kind: "link", link });
    }
  }
  for (const name of GROUP_ORDER) {
    const list = groups.get(name);
    if (list && list.length > 0) items.push({ kind: "group", label: name, links: list });
  }
  return items;
}

// True when the current path belongs to this link (the link itself or a page below it), preferring the longest match.
export function isActive(pathname: string, href: string, allHrefs: string[]): boolean {
  const matches = (h: string) => pathname === h || pathname.startsWith(h + "/");
  if (!matches(href)) return false;
  return !allHrefs.some((other) => other.length > href.length && matches(other));
}
