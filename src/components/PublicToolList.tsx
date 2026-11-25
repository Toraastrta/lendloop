"use client";

import { useQuery } from "convex/react";
import { useState } from "react";
import { api } from "../../convex/_generated/api";
import { CategoryFilter } from "./CategoryFilter";

export function PublicToolList() {
  const [category, setCategory] = useState("");
  const tools = useQuery(api.tools.listPublic, { category: category || undefined });

  return (
    <section className="space-y-4">
      <CategoryFilter value={category} onChange={setCategory} />
      {tools === undefined ? (
        <p className="text-stone-500">Loading tools…</p>
      ) : tools.length === 0 ? (
        <p className="text-stone-500">No tools listed{category ? ` in ${category}` : ""} yet.</p>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {tools.map((t) => (
            <li key={t._id} className="rounded-lg border border-stone-200 bg-white p-4">
              <p className="font-medium">{t.name}</p>
              <p className="text-sm text-stone-500">{t.category}</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
