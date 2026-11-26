"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { isActive, type NavItem } from "@/lib/nav-groups";

// The grouped menu of the new look. A group is a button that opens a short list of links (disclosure pattern: a button with
// aria-expanded, plain links inside). Escape or a click outside closes it and so does going to another page.
export function NavMenu({ items }: { items: NavItem[] }) {
  const pathname = usePathname();
  // The open menu belongs to the page it was opened on: going to another page closes it without an effect.
  const [openState, setOpenState] = useState<{ path: string; label: string } | null>(null);
  const open = openState && openState.path === pathname ? openState.label : null;
  const setOpen = (label: string | null) => setOpenState(label ? { path: pathname, label } : null);
  const root = useRef<HTMLElement>(null);
  const allHrefs = items.flatMap((i) => (i.kind === "link" ? [i.link.href] : i.links.map((l) => l.href)));

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpenState(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenState(null);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, []);

  return (
    <nav ref={root} aria-label="Main" className="flex flex-wrap items-center gap-x-1 gap-y-1">
      {items.map((item) => {
        if (item.kind === "link") {
          const active = isActive(pathname, item.link.href, allHrefs);
          return (
            <Link key={item.link.href} href={item.link.href} aria-current={active ? "page" : undefined} className="gk-nav-item" data-active={active || undefined}>
              {item.link.label}
            </Link>
          );
        }
        const active = item.links.some((l) => isActive(pathname, l.href, allHrefs));
        const isOpen = open === item.label;
        return (
          <div key={item.label} className="relative">
            <button type="button" aria-expanded={isOpen} aria-haspopup="true" onClick={() => setOpen(isOpen ? null : item.label)} className="gk-nav-item" data-active={active || undefined}>
              {item.label}
              <span aria-hidden className="ml-1 text-[10px]">▾</span>
            </button>
            {isOpen && (
              <ul className="gk-nav-pop absolute left-0 top-full z-40 mt-1 min-w-52 rounded-lg py-1">
                {item.links.map((l) => (
                  <li key={l.href}>
                    <Link href={l.href} aria-current={isActive(pathname, l.href, allHrefs) ? "page" : undefined} className="gk-nav-pop-link block px-4 py-2 text-sm">
                      {l.label}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
    </nav>
  );
}
