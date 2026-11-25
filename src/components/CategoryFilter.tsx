"use client";

import { CATEGORIES } from "../../convex/lib/validate";

export function CategoryFilter({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by category">
      {["", ...CATEGORIES].map((c) => (
        <button
          key={c || "all"}
          type="button"
          onClick={() => onChange(c)}
          aria-pressed={value === c}
          className={`rounded-full border px-3 py-1 text-sm transition-colors ${
            value === c ? "border-emerald-700 bg-emerald-700 text-white" : "border-stone-300 bg-white hover:bg-stone-100"
          }`}
        >
          {c || "All"}
        </button>
      ))}
    </div>
  );
}
