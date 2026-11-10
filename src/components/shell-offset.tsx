"use client";

import { useEffect } from "react";

// Keeps --shell-h equal to the height of the sticky top bar, so table headings stick just below it
// (the bar grows to two lines on a narrow laptop screen).
export function ShellOffset({ targetId }: { targetId: string }) {
  useEffect(() => {
    const el = document.getElementById(targetId);
    if (!el) return;
    const set = () => document.documentElement.style.setProperty("--shell-h", `${el.getBoundingClientRect().height}px`);
    set();
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => ro.disconnect();
  }, [targetId]);
  return null;
}
