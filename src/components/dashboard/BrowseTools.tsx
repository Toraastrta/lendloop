"use client";

import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { errorMessage } from "@/lib/format";
import { CategoryFilter } from "../CategoryFilter";
import { SearchBox } from "../SearchBox";
import { ToolPhoto } from "../ToolPhoto";

export function BrowseTools() {
  const [category, setCategory] = useState("");
  const [q, setQ] = useState("");
  const tools = useQuery(api.tools.listForMembers, { category: category || undefined, q: q || undefined });
  return (
    <section className="space-y-4">
      <SearchBox onSearch={setQ} placeholder="Search names and descriptions" />
      <CategoryFilter value={category} onChange={setCategory} />
      {tools === undefined ? (
        <p className="text-stone-500">Loading…</p>
      ) : tools.length === 0 ? (
        <p className="text-stone-500">{q ? `Nothing matches “${q}”.` : "Nothing here yet."}</p>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {tools.map((t) => (
            <li key={t._id} className="flex gap-4 rounded-lg border border-stone-200 bg-white p-4">
              <ToolPhoto url={t.photoUrl} name={t.name} category={t.category} className="h-16 w-20 shrink-0 rounded-md" />
              <div className="min-w-0 flex-1 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-medium">{t.name}</p>
                    <p className="text-sm text-stone-500">
                      {t.category} · {t.condition}
                    </p>
                  </div>
                  {t.trustedLender && (
                    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">Trusted Lender</span>
                  )}
                </div>
                {t.description && <p className="text-sm text-stone-700">{t.description}</p>}
                {t.isMine ? <p className="text-xs text-stone-400">Your listing</p> : <RequestForm toolId={t._id} />}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function RequestForm({ toolId }: { toolId: Id<"tools"> }) {
  const request = useMutation(api.loans.request);
  const today = new Date().toISOString().slice(0, 10);
  const [startDate, setStart] = useState(today);
  const [endDate, setEnd] = useState(today);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await request({ toolId, startDate, endDate });
      setStatus({ ok: true, text: "Request sent." });
    } catch (err) {
      setStatus({ ok: false, text: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-wrap items-end gap-2 text-sm">
      <label className="flex flex-col">
        <span className="text-xs text-stone-500">From</span>
        <input type="date" min={today} value={startDate} onChange={(e) => setStart(e.target.value)} className="rounded border border-stone-300 px-2 py-1" required />
      </label>
      <label className="flex flex-col">
        <span className="text-xs text-stone-500">To</span>
        <input type="date" min={startDate} value={endDate} onChange={(e) => setEnd(e.target.value)} className="rounded border border-stone-300 px-2 py-1" required />
      </label>
      <button disabled={busy} className="rounded-md bg-emerald-700 px-3 py-1.5 font-medium text-white hover:bg-emerald-800 disabled:opacity-50">
        Request
      </button>
      {status && <p className={`w-full text-xs ${status.ok ? "text-emerald-700" : "text-red-700"}`}>{status.text}</p>}
    </form>
  );
}
