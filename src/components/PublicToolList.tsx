"use client";

import { useQuery } from "convex/react";
import { useState } from "react";
import { api } from "../../convex/_generated/api";
import { CategoryFilter } from "./CategoryFilter";
import { SearchBox } from "./SearchBox";

export function PublicToolList() {
  const [category, setCategory] = useState("");
  const [q, setQ] = useState("");
  const tools = useQuery(api.tools.listPublic, { category: category || undefined, q: q || undefined });

  return (
    <section className="space-y-4">
      <SearchBox onSearch={setQ} placeholder="Search tools by name" />
      <CategoryFilter value={category} onChange={setCategory} />
      {tools === undefined ? (
        <p className="text-stone-500">Loading tools…</p>
      ) : tools.length === 0 ? (
        <p className="text-stone-500">
          {q ? `No tools match “${q}”${category ? ` in ${category}` : ""}.` : `No tools listed${category ? ` in ${category}` : ""} yet.`}
        </p>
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
