"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";

export type ProductOption = { id: string; name: string; price: number };

// A plain <select> is unusable once the catalog has hundreds of products —
// there's no way to find one without scrolling through the whole list. This
// is a type-to-filter combobox over the same product list instead.
export function ProductCombobox({
  products,
  value,
  onChange,
  ariaLabel,
}: {
  products: ProductOption[];
  value: string;
  onChange: (productId: string) => void;
  ariaLabel: string;
}) {
  const selected = products.find((p) => p.id === value);
  const selectedDisplay = selected ? `${selected.name} (Rs. ${selected.price})` : "";
  const [query, setQuery] = useState(selectedDisplay);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const listboxId = useId();

  // Keep the displayed text in sync if the row's value changes from outside
  // (e.g. a fresh row added with the catalog's first product as default).
  // Adjusted during render, not via an effect, to avoid a cascading re-render.
  const [lastValue, setLastValue] = useState(value);
  if (value !== lastValue) {
    setLastValue(value);
    setQuery(selectedDisplay);
  }

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    // If the query exactly matches the currently selected product's display
    // text, treat it as "not actively searching" and show everything.
    if (!q || (selected && q === `${selected.name} (rs. ${selected.price})`.toLowerCase())) {
      return products.slice(0, 50);
    }
    return products.filter((p) => p.name.toLowerCase().includes(q)).slice(0, 50);
  }, [query, products, selected]);

  useEffect(() => {
    function onPointerDown(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
        const current = products.find((p) => p.id === value);
        setQuery(current ? `${current.name} (Rs. ${current.price})` : "");
      }
    }
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [value, products]);

  function selectProduct(p: ProductOption) {
    onChange(p.id);
    setQuery(`${p.name} (Rs. ${p.price})`);
    setOpen(false);
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setOpen(true);
      setActiveIndex((i) => Math.min(i + 1, matches.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (matches[activeIndex]) selectProduct(matches[activeIndex]);
    } else if (e.key === "Escape") {
      setOpen(false);
    }
  }

  return (
    <div ref={containerRef} className="relative flex-1">
      <input type="hidden" name="productId" value={value} />
      <input
        type="text"
        aria-label={ariaLabel}
        role="combobox"
        aria-expanded={open}
        aria-controls={listboxId}
        value={query}
        placeholder="Search products…"
        onFocus={() => {
          setOpen(true);
          setActiveIndex(0);
        }}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
          setActiveIndex(0);
        }}
        onKeyDown={onKeyDown}
        className="w-full rounded-md border border-slate-300 dark:border-slate-600 px-2 py-1.5 text-sm bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
      />
      {open && (
        <ul
          id={listboxId}
          role="listbox"
          className="absolute z-20 mt-1 max-h-64 w-full overflow-auto rounded-md border border-slate-300 bg-white py-1 text-sm shadow-lg dark:border-slate-600 dark:bg-slate-700"
        >
          {matches.map((p, i) => (
            <li
              key={p.id}
              role="option"
              aria-selected={p.id === value}
              onMouseEnter={() => setActiveIndex(i)}
              onClick={() => selectProduct(p)}
              className={`cursor-pointer px-3 py-1.5 text-slate-900 dark:text-slate-100 ${
                i === activeIndex ? "bg-slate-100 dark:bg-slate-600" : ""
              }`}
            >
              {p.name} (Rs. {p.price})
            </li>
          ))}
          {matches.length === 0 && <li className="px-3 py-1.5 text-slate-500 dark:text-slate-400">No matching products.</li>}
        </ul>
      )}
    </div>
  );
}
