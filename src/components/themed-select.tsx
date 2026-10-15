"use client";

import { useEffect, useId, useRef, useState } from "react";

// Native <select> popups are rendered by the OS/browser and largely ignore
// page CSS (even `color-scheme` and per-<option> colors) — confirmed via
// testing on Chromium/Linux, with and without OS-level dark mode active.
// This is a fully custom, div-based listbox so the open dropdown is
// guaranteed to render in our theme on every browser, not just the ones
// whose native popup happens to respect it. Submits via a hidden input so
// it still works inside a plain <form action="..."> GET filter form.
export type SelectOption = { value: string; label: string };

export function ThemedSelect({
  name,
  options,
  defaultValue = "",
  placeholder,
  className,
}: {
  name: string;
  options: SelectOption[];
  defaultValue?: string;
  placeholder: string;
  className?: string;
}) {
  const [value, setValue] = useState(defaultValue);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const optionRefs = useRef<(HTMLLIElement | null)[]>([]);
  const listboxId = useId();

  const allOptions = [{ value: "", label: placeholder }, ...options];
  const selectedLabel = allOptions.find((o) => o.value === value)?.label ?? placeholder;

  useEffect(() => {
    function onPointerDown(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, []);

  useEffect(() => {
    if (open) optionRefs.current[activeIndex]?.scrollIntoView({ block: "nearest" });
  }, [open, activeIndex]);

  function openDropdown() {
    const idx = allOptions.findIndex((o) => o.value === value);
    setActiveIndex(idx >= 0 ? idx : 0);
    setOpen(true);
  }

  function selectOption(v: string) {
    setValue(v);
    setOpen(false);
    buttonRef.current?.focus();
  }

  function onButtonKeyDown(e: React.KeyboardEvent) {
    if (e.key === "ArrowDown" || e.key === "Enter" || e.key === " " || e.key === "ArrowUp") {
      e.preventDefault();
      openDropdown();
    }
  }

  function onListKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
      buttonRef.current?.focus();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((i) => Math.min(i + 1, allOptions.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      selectOption(allOptions[activeIndex].value);
    } else if (e.key === "Tab") {
      setOpen(false);
    }
  }

  return (
    <div ref={containerRef} className={`relative ${className ?? ""}`}>
      <input type="hidden" name={name} value={value} />
      <button
        ref={buttonRef}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listboxId}
        onClick={() => (open ? setOpen(false) : openDropdown())}
        onKeyDown={onButtonKeyDown}
        className="flex w-full items-center justify-between gap-2 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-500 focus:outline-2 focus:outline-offset-1 focus:outline-slate-500 dark:border-slate-600 dark:bg-slate-700 dark:text-slate-100 dark:focus:border-slate-400 dark:focus:outline-slate-400"
      >
        <span>{selectedLabel}</span>
        <span aria-hidden="true" className="text-slate-400 dark:text-slate-500">
          ▾
        </span>
      </button>

      {open && (
        <ul
          id={listboxId}
          role="listbox"
          tabIndex={-1}
          onKeyDown={onListKeyDown}
          ref={(el) => {
            if (el) el.focus();
          }}
          className="absolute z-20 mt-1 max-h-64 w-full min-w-max overflow-auto rounded-md border border-slate-300 bg-white py-1 text-sm shadow-lg outline-none dark:border-slate-600 dark:bg-slate-700"
        >
          {allOptions.map((o, i) => (
            <li
              key={o.value}
              ref={(el) => {
                optionRefs.current[i] = el;
              }}
              role="option"
              aria-selected={value === o.value}
              onMouseEnter={() => setActiveIndex(i)}
              onClick={() => selectOption(o.value)}
              className={`cursor-pointer px-3 py-1.5 text-slate-900 dark:text-slate-100 ${
                i === activeIndex ? "bg-slate-100 dark:bg-slate-600" : ""
              }`}
            >
              {o.label}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
