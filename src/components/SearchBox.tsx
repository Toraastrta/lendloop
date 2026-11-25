"use client";

import { useEffect, useState } from "react";

/** Text input that reports its value 250 ms after the user stops typing. */
export function SearchBox({ onSearch, placeholder }: { onSearch: (q: string) => void; placeholder: string }) {
  const [value, setValue] = useState("");
  useEffect(() => {
    const id = setTimeout(() => onSearch(value.trim()), 250);
    return () => clearTimeout(id);
  }, [value, onSearch]);

  return (
    <div className="relative max-w-md">
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        aria-hidden
        className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-400"
      >
        <circle cx="11" cy="11" r="7" />
        <path d="M20 20l-3.5-3.5" />
      </svg>
      <input
        type="search"
        value={value}
        maxLength={80}
        onChange={(e) => setValue(e.target.value)}
        placeholder={placeholder}
        aria-label="Search tools"
        className="w-full rounded-md border border-stone-300 bg-white py-1.5 pl-8 pr-2 text-sm"
      />
    </div>
  );
}
