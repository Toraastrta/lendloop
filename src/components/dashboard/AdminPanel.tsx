"use client";

import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { api } from "../../../convex/_generated/api";
import { errorMessage, timeAgo } from "@/lib/format";
import { LoanRow } from "./LoanLists";

export function AdminPanel() {
  const loans = useQuery(api.loans.adminListAll);
  const users = useQuery(api.users.adminList);
  const tools = useQuery(api.tools.listPublic, {});
  const failed = useQuery(api.notifications.adminFailedDeliveries);
  const setTrusted = useMutation(api.users.setTrustedLender);
  const removeTool = useMutation(api.tools.remove);
  const retry = useMutation(api.notifications.adminRetryDelivery);
  const [error, setError] = useState<string | null>(null);

  async function run(p: Promise<unknown>) {
    setError(null);
    try {
      await p;
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  return (
    <div className="space-y-8">
      {error && <p className="text-sm text-red-700">{error}</p>}

      <section className="space-y-2">
        <h2 className="font-medium">Failed notifications</h2>
        {failed === undefined ? null : failed.length === 0 ? (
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
        )}
      </section>

      <section className="space-y-2">
        <h2 className="font-medium">Users</h2>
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
      </section>

      <section className="space-y-2">
        <h2 className="font-medium">All listings</h2>
        <ul className="divide-y divide-stone-200 rounded-lg border border-stone-200 bg-white">
          {tools?.map((t) => (
            <li key={t._id} className="flex items-center justify-between p-3 text-sm">
              <span>
                {t.name} <span className="text-stone-400">· {t.category}</span>
              </span>
              <button
                type="button"
                className="text-red-700 hover:underline"
                onClick={() => confirm(`Delete "${t.name}"?`) && run(removeTool({ toolId: t._id }))}
              >
                Delete
              </button>
            </li>
          ))}
        </ul>
      </section>

      <section className="space-y-2">
        <h2 className="font-medium">All loans</h2>
        {loans === undefined ? null : loans.length === 0 ? (
          <p className="text-sm text-stone-500">No loans yet.</p>
        ) : (
          <ul className="divide-y divide-stone-200 overflow-hidden rounded-lg border border-stone-200 bg-white">
            {loans.map((l) => (
              <LoanRow key={l._id} loan={l} who={`${l.borrowerName} borrowing from ${l.lenderName}`} />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
