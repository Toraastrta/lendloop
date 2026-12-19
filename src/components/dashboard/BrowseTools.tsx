"use client";

import { useQuery } from "convex/react";
import { useState } from "react";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { CategoryFilter } from "../CategoryFilter";
import { Modal } from "../Modal";
import { SearchBox } from "../SearchBox";
import { ToolPhoto } from "../ToolPhoto";
import { ToolDetailBody } from "./ToolDetailDialog";

export function BrowseTools() {
  const [category, setCategory] = useState("");
  const [q, setQ] = useState("");
  const [openId, setOpenId] = useState<Id<"tools"> | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const tools = useQuery(api.tools.listForMembers, { category: category || undefined, q: q || undefined });

  return (
    <section className="space-y-4">
      <SearchBox onSearch={setQ} placeholder="Search names and descriptions" />
      <CategoryFilter value={category} onChange={setCategory} />
      {notice && (
        <p role="status" className="rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          {notice}
        </p>
      )}
      {tools === undefined ? (
        <p className="text-stone-500">Loading…</p>
      ) : tools.length === 0 ? (
        <p className="text-stone-500">{q ? `Nothing matches “${q}”.` : "Nothing here yet."}</p>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {tools.map((t) => (
            <li key={t._id} className="relative flex gap-4 rounded-lg border border-stone-200 bg-white p-4 hover:border-stone-300 hover:bg-stone-50">
              <ToolPhoto url={t.photoUrl} name={t.name} category={t.category} className="h-16 w-20 shrink-0 rounded-md" />
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex items-start justify-between gap-2">
                  {/* The whole card opens the details: this button's ::after covers it. */}
                  <button
                    type="button"
                    onClick={() => {
                      setNotice(null);
                      setOpenId(t._id);
                    }}
                    aria-haspopup="dialog"
                    className="text-left font-medium after:absolute after:inset-0 after:rounded-lg focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-emerald-700"
                  >
                    {t.name}
                  </button>
                  {t.trustedLender && (
                    <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">Trusted Lender</span>
                  )}
                </div>
                <p className="text-sm text-stone-500">
                  {t.category} · {t.condition} ·{" "}
                  {t.availability === "on_loan" ? (
                    <span className="font-medium text-amber-800">On loan</span>
                  ) : (
                    <span className="font-medium text-emerald-800">Available</span>
                  )}
                </p>
                {t.description && <p className="line-clamp-2 text-sm text-stone-700">{t.description}</p>}
                <p className="text-xs font-medium text-emerald-800">{t.isMine ? "Your listing" : "View details & request →"}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
      <Modal open={openId !== null} onClose={() => setOpenId(null)} labelledBy="tool-detail-title">
        {openId && (
          <>
            <ToolDetailBody
              toolId={openId}
              onRequested={() => {
                setOpenId(null);
                setNotice("Request sent. You'll find it under My requests.");
              }}
            />
            <div className="flex justify-end border-t border-stone-100 px-5 py-3">
              <button type="button" onClick={() => setOpenId(null)} className="rounded-md border border-stone-300 bg-white px-3 py-1 text-sm font-medium">
                Close
              </button>
            </div>
          </>
        )}
      </Modal>
    </section>
  );
}
