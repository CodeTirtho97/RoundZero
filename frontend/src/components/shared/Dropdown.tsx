// Custom select dropdown (themed, animated, click-outside close) that supports
// an icon per option — unlike a native <select>.
import { useEffect, useRef, useState } from "react";

import { CheckIcon, ChevronDownIcon } from "./icons";

export interface Option {
  value: string;
  label: string;
  icon?: string; // image url
}

interface DropdownProps {
  value: string | null;
  onChange: (v: string | null) => void;
  options: Option[];
  placeholder?: string;
  allowEmpty?: boolean;
  emptyLabel?: string;
}

export default function Dropdown({
  value,
  onChange,
  options,
  placeholder = "Select…",
  allowEmpty = false,
  emptyLabel = "None",
}: DropdownProps) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const selected = options.find((o) => o.value === value) ?? null;

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const pick = (v: string | null) => {
    onChange(v);
    setOpen(false);
  };

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className="flex w-full items-center justify-between rounded-lg border border-gray-300 bg-white px-3 py-2.5 text-sm shadow-sm outline-none transition focus:border-amber-500 focus:ring-2 focus:ring-amber-500/30 dark:border-white/10 dark:bg-white/5 dark:shadow-none"
      >
        <span className="flex items-center gap-2">
          {selected?.icon && <img src={selected.icon} alt="" className="h-4 w-4" />}
          <span className={selected ? "text-gray-900 dark:text-white" : "text-gray-400"}>
            {selected ? selected.label : placeholder}
          </span>
        </span>
        <ChevronDownIcon className={`h-4 w-4 text-gray-400 transition-transform duration-200 ${open ? "rotate-180" : ""}`} />
      </button>

      <div
        role="listbox"
        className={`scrollbar-thin absolute z-40 mt-2 max-h-72 w-full origin-top overflow-auto rounded-xl border border-black/10 bg-white py-1 shadow-xl transition duration-150 ease-out dark:border-white/10 dark:bg-gray-900 ${
          open ? "scale-100 opacity-100" : "pointer-events-none -translate-y-1 scale-95 opacity-0"
        }`}
      >
        {allowEmpty && (
          <button
            type="button"
            onClick={() => pick(null)}
            className="flex w-full items-center justify-between px-3 py-2 text-left text-sm text-gray-600 transition hover:bg-black/5 dark:text-gray-400 dark:hover:bg-white/10"
          >
            {emptyLabel}
            {value === null && <CheckIcon className="h-4 w-4 text-amber-500" />}
          </button>
        )}
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            onClick={() => pick(o.value)}
            className="flex w-full items-center justify-between px-3 py-2 text-left text-sm text-gray-700 transition hover:bg-black/5 dark:text-gray-200 dark:hover:bg-white/10"
          >
            <span className="flex items-center gap-2">
              {o.icon && <img src={o.icon} alt="" className="h-4 w-4" />}
              {o.label}
            </span>
            {value === o.value && <CheckIcon className="h-4 w-4 text-amber-500" />}
          </button>
        ))}
      </div>
    </div>
  );
}
