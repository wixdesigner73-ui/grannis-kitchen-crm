"use client";

import { useEffect, useState } from "react";

// Reflects/toggles the `dark` class on <html> that the blocking script in
// layout.tsx sets before hydration. Starts undefined (not yet mounted) so
// the button doesn't render a possibly-wrong icon during SSR, matching
// what the blocking script already put on the page.
export function ThemeToggle() {
  const [isDark, setIsDark] = useState<boolean | null>(null);

  useEffect(() => {
    // Reading truth from the DOM the blocking script already mutated, not
    // deriving React state from props/state — the legitimate "external
    // system" case the set-state-in-effect rule can't distinguish from.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setIsDark(document.documentElement.classList.contains("dark"));
  }, []);

  if (isDark === null) {
    return <span className="h-8 w-16 shrink-0" aria-hidden="true" />;
  }

  return (
    <button
      type="button"
      onClick={() => {
        const next = !isDark;
        document.documentElement.classList.toggle("dark", next);
        localStorage.setItem("theme", next ? "dark" : "light");
        setIsDark(next);
      }}
      aria-pressed={isDark}
      className="flex items-center gap-1.5 rounded-md border border-slate-300 px-2.5 py-1.5 text-sm text-slate-600 hover:bg-slate-50 dark:border-slate-600 dark:text-slate-300 dark:hover:bg-slate-700"
    >
      <span aria-hidden="true">{isDark ? "☀️" : "🌙"}</span>
      {isDark ? "Light" : "Dark"}
    </button>
  );
}
