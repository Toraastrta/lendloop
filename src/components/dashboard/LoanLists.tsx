"use client";

import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { api } from "../../../convex/_generated/api";
import type { FunctionReturnType } from "convex/server";
import type { Id } from "../../../convex/_generated/dataModel";
import { AUTOMATION_LABELS, errorMessage, timeAgo } from "@/lib/format";

export type Loan = FunctionReturnType<typeof api.loans.myRequests>[number];

const STATUS_STYLE: Record<string, string> = {
  pending: "bg-stone-100 text-stone-700",
  approved: "bg-emerald-100 text-emerald-800",
  rejected: "bg-red-100 text-red-800",
  returned: "bg-sky-100 text-sky-800",
  cancelled: "bg-stone-100 text-stone-500",
};

/** Runs a loan mutation once: the row's buttons are disabled while it is in flight. */
function useLoanAction() {
  const [busy, setBusy] = useState<Id<"loans"> | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function run(fn: (a: { loanId: Id<"loans"> }) => Promise<unknown>, loanId: Id<"loans">) {
    if (busy) return;
    setError(null);
    setBusy(loanId);
    try {
      await fn({ loanId });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }
  return { busy, error, run };
}

const btn = "rounded-md border px-3 py-1 text-sm font-medium disabled:opacity-50";

export function isOverdue(loan: Loan) {
  return loan.status === "approved" && loan.endDate < new Date().toISOString().slice(0, 10);
}

export function LoanRow({ loan, who, children }: { loan: Loan; who: string; children?: React.ReactNode }) {
  const last = loan.automation[0];
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 p-4">
      <div className="space-y-1">
        <p className="font-medium">
          {loan.toolName}{" "}
          <span className={`ml-1 rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_STYLE[loan.status]}`}>{loan.status}</span>
          {isOverdue(loan) && <span className="ml-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">overdue</span>}
        </p>
        <p className="text-sm text-stone-500">
          {loan.startDate} → {loan.endDate}
          {who && ` · ${who}`}
        </p>
        {last && (
          <p className="text-xs text-stone-400" title={new Date(last.at).toLocaleString()}>
            {AUTOMATION_LABELS[last.kind] ?? last.kind} {timeAgo(last.at)}
          </p>
        )}
      </div>
      {children && <div className="flex gap-2">{children}</div>}
    </li>
  );
}

function List({ loans, empty, render }: { loans: Loan[] | undefined; empty: string; render: (l: Loan) => React.ReactNode }) {
  if (loans === undefined) return <p className="text-stone-500">Loading…</p>;
  if (loans.length === 0) return <p className="text-stone-500">{empty}</p>;
  return <ul className="divide-y divide-stone-200 rounded-lg border border-stone-200 bg-white">{loans.map(render)}</ul>;
}

export function MyRequests() {
  const loans = useQuery(api.loans.myRequests);
  const cancel = useMutation(api.loans.cancel);
  const { busy, error, run } = useLoanAction();
  return (
    <div className="space-y-3">
      {error && <p className="text-sm text-red-700">{error}</p>}
      <List
        loans={loans}
        empty="You haven't requested anything yet."
        render={(l) => (
          <LoanRow key={l._id} loan={l} who={`from ${l.lenderName ?? "a neighbor"}${l.lenderTrusted ? " (Trusted Lender)" : ""}`}>
            {l.status === "pending" && (
              <button type="button" disabled={busy !== null} className={`${btn} border-stone-300 bg-white`} onClick={() => run(cancel, l._id)}>
                {busy === l._id ? "Cancelling…" : "Cancel request"}
              </button>
            )}
          </LoanRow>
        )}
      />
    </div>
  );
}

export function IncomingRequests() {
  const loans = useQuery(api.loans.incoming);
  const approve = useMutation(api.loans.approve);
  const reject = useMutation(api.loans.reject);
  const markReturned = useMutation(api.loans.markReturned);
  const { busy, error, run } = useLoanAction();
  const off = busy !== null;
  return (
    <div className="space-y-3">
      {error && <p className="text-sm text-red-700">{error}</p>}
      <List
        loans={loans}
        empty="No requests for your tools yet."
        render={(l) => (
          <LoanRow key={l._id} loan={l} who={`by ${l.borrowerName ?? "a neighbor"}`}>
            {l.status === "pending" && (
              <>
                <button type="button" disabled={off} className={`${btn} border-emerald-700 bg-emerald-700 text-white`} onClick={() => run(approve, l._id)}>
                  Approve
                </button>
                <button type="button" disabled={off} className={`${btn} border-stone-300 bg-white`} onClick={() => run(reject, l._id)}>
                  Decline
                </button>
              </>
            )}
            {l.status === "approved" && (
              <button type="button" disabled={off} className={`${btn} border-stone-300 bg-white`} onClick={() => run(markReturned, l._id)}>
                Mark returned
              </button>
            )}
          </LoanRow>
        )}
      />
    </div>
  );
}
