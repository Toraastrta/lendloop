"use client";

import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { CATEGORIES } from "../../../convex/lib/validate";
import { errorMessage } from "@/lib/format";

export function MyListings() {
  const tools = useQuery(api.tools.myListings);
  const remove = useMutation(api.tools.remove);
  const [error, setError] = useState<string | null>(null);

  async function onRemove(toolId: Id<"tools">) {
    if (!confirm("Delete this listing? Pending requests will be declined.")) return;
    try {
      await remove({ toolId });
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  return (
    <section className="space-y-6">
      <NewToolForm />
      {error && <p className="text-sm text-red-700">{error}</p>}
      {tools === undefined ? (
        <p className="text-stone-500">Loading…</p>
      ) : tools.length === 0 ? (
        <p className="text-stone-500">You haven&apos;t listed any tools yet.</p>
      ) : (
        <ul className="divide-y divide-stone-200 rounded-lg border border-stone-200 bg-white">
          {tools.map((t) => (
            <li key={t._id} className="flex items-center justify-between gap-4 p-4">
              <div>
                <p className="font-medium">{t.name}</p>
                <p className="text-sm text-stone-500">
                  {t.category} · {t.condition}
                </p>
              </div>
              <button type="button" onClick={() => onRemove(t._id)} className="text-sm text-red-700 hover:underline">
                Delete
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function NewToolForm() {
  const create = useMutation(api.tools.create);
  const [form, setForm] = useState({ name: "", category: CATEGORIES[0] as string, condition: "Good", description: "" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await create(form);
      setForm({ ...form, name: "", description: "" });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const input = "rounded border border-stone-300 px-2 py-1.5";
  return (
    <form onSubmit={submit} className="grid gap-3 rounded-lg border border-stone-200 bg-white p-4 sm:grid-cols-2">
      <h2 className="font-medium sm:col-span-2">List a tool</h2>
      <label className="flex flex-col gap-1 text-sm">
        Name
        <input className={input} maxLength={80} required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        Category
        <select className={input} value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
          {CATEGORIES.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-sm">
        Condition
        <input className={input} maxLength={40} required value={form.condition} onChange={(e) => setForm({ ...form, condition: e.target.value })} />
      </label>
      <label className="flex flex-col gap-1 text-sm sm:col-span-2">
        Short description
        <textarea className={input} maxLength={500} rows={2} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
      </label>
      {error && <p className="text-sm text-red-700 sm:col-span-2">{error}</p>}
      <button disabled={busy} className="justify-self-start rounded-md bg-emerald-700 px-4 py-1.5 text-sm font-medium text-white hover:bg-emerald-800 disabled:opacity-50">
        Add listing
      </button>
    </form>
  );
}
