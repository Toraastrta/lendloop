"use client";

import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { api } from "../../../convex/_generated/api";
import { errorMessage, timeAgo } from "@/lib/format";
import { List, LoanRow } from "./LoanLists";

type Section = "loans" | "listings" | "users" | "failed";

export function AdminPanel() {
  const loans = useQuery(api.loans.adminListAll);
  const users = useQuery(api.users.adminList);
  const tools = useQuery(api.tools.adminListAll);
  const failed = useQuery(api.notifications.adminFailedDeliveries);
  const setTrusted = useMutation(api.users.setTrustedLender);
  const removeTool = useMutation(api.tools.remove);
  const retry = useMutation(api.notifications.adminRetryDelivery);
  const [section, setSection] = useState<Section>("loans");
  const [error, setError] = useState<string | null>(null);

  async function run(p: Promise<unknown>) {
    setError(null);
    try {
      await p;
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  const sections: { id: Section; label: string; count: number | undefined; alert?: boolean }[] = [
    { id: "loans", label: "Loans", count: loans?.length },
    { id: "listings", label: "Listings", count: tools?.length },
    { id: "users", label: "Users", count: users?.length },
    { id: "failed", label: "Failed notifications", count: failed?.length, alert: (failed?.length ?? 0) > 0 },
  ];

  return (
    <div className="space-y-4">
      <div role="tablist" aria-label="Admin sections" className="inline-flex flex-wrap gap-1 rounded-lg bg-stone-100 p-1">
        {sections.map((s) => {
          const on = section === s.id;
          return (
            <button
              key={s.id}
              role="tab"
              type="button"
              aria-selected={on}
              onClick={() => setSection(s.id)}
              className={`rounded-md px-3 py-1 text-sm font-medium ${on ? "bg-white text-stone-900 shadow-sm" : "text-stone-600 hover:text-stone-900"}`}
            >
              {s.label}{" "}
              {s.count !== undefined && (
                <span
                  className={`ml-0.5 rounded-full px-1.5 text-xs ${
                    s.alert ? "bg-red-600 text-white" : on ? "bg-stone-100 text-stone-600" : "bg-stone-200 text-stone-600"
                  }`}
                >
                  {s.count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {error && <p className="text-sm text-red-700">{error}</p>}

      <div role="tabpanel">
        {section === "loans" && (
          <List
            loans={loans}
            empty="No loans yet."
            render={(l) => <LoanRow key={l._id} loan={l} who={`${l.borrowerName} borrowing from ${l.lenderName}`} />}
          />
        )}

        {section === "listings" && (
          <ul className="divide-y divide-stone-200 rounded-lg border border-stone-200 bg-white">
            {tools?.length === 0 && <li className="p-3 text-sm text-stone-500">No listings.</li>}
            {tools?.map((t) => (
              <li key={t._id} className="flex items-center justify-between p-3 text-sm">
                <span>
                  {t.name} <span className="text-stone-400">· {t.category} · by {t.ownerName}</span>
                </span>
                <button
                  type="button"
                  className="text-red-700 hover:underline"
                  onClick={() => confirm(`Delete "${t.name}"? Its pending requests will be declined.`) && run(removeTool({ toolId: t._id }))}
                >
                  Delete
                </button>
              </li>
            ))}
          </ul>
        )}

        {section === "users" && (
          <ul className="divide-y divide-stone-200 rounded-lg border border-stone-200 bg-white">
            {users?.map((u) => (
              <li key={u._id} className="flex items-center justify-between p-3 text-sm">
                <span>
                  {u.name} <span className="text-stone-400">({u.role})</span>
                </span>
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={u.trustedLender} onChange={(e) => run(setTrusted({ userId: u._id, trusted: e.target.checked }))} />
                  Trusted Lender
                </label>
              </li>
            ))}
          </ul>
        )}

        {section === "failed" &&
          (failed === undefined ? null : failed.length === 0 ? (
            <p className="text-sm text-stone-500">None. All webhook deliveries succeeded or are still retrying.</p>
          ) : (
            <ul className="divide-y divide-stone-200 rounded-lg border border-red-200 bg-white">
              {failed.map((f) => (
                <li key={f._id} className="flex items-center justify-between gap-3 p-3 text-sm">
                  <span>
                    {f.type} · {f.attempts} attempts · {f.lastError} · {timeAgo(f.updatedAt)}
                  </span>
                  <button type="button" className="text-emerald-800 hover:underline" onClick={() => run(retry({ outboxId: f._id }))}>
                    Retry
                  </button>
                </li>
              ))}
            </ul>
          ))}
      </div>
    </div>
  );
}
