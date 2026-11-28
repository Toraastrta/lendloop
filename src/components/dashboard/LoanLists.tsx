"use client";

import { useMutation, useQuery } from "convex/react";
import { createContext, useContext, useState } from "react";
import { api } from "../../../convex/_generated/api";
import type { FunctionReturnType } from "convex/server";
import type { Id } from "../../../convex/_generated/dataModel";
import { AUTOMATION_LABELS, errorMessage, timeAgo } from "@/lib/format";

export type Loan = FunctionReturnType<typeof api.loans.myRequests>[number];

import { LoanDetailDialog, STATUS_STYLE } from "./LoanDetailDialog";

/** Runs a loan mutation once: the row's buttons are disabled while it is in flight. */
function useLoanAction() {
  const [busy, setBusy] = useState<Id<"loans"> | null>(null);
  // Remember which loan the error belongs to, so the dialog for that loan can show it too.
  const [failed, setFailed] = useState<{
    loanId: Id<"loans">;
    message: string;
  } | null>(null);
  async function run(fn: (a: { loanId: Id<"loans"> }) => Promise<unknown>, loanId: Id<"loans">) {
    if (busy) return;
    setFailed(null);
    setBusy(loanId);
    try {
      await fn({ loanId });
    } catch (e) {
      setFailed({ loanId, message: errorMessage(e) });
    } finally {
      setBusy(null);
    }
  }
  const errorFor = (loanId: Id<"loans">) => (failed?.loanId === loanId ? failed.message : null);
  return { busy, error: failed?.message ?? null, errorFor, run };
}

const btn = "rounded-md border px-3 py-1 text-sm font-medium disabled:opacity-50";

export function isOverdue(loan: Loan) {
  return loan.status === "approved" && loan.endDate < new Date().toISOString().slice(0, 10);
}

/** Which loan's dialog is open. Held by List (not the row) so a row whose
 *  status changes while its dialog is open stays mounted until it is closed,
 *  even if it no longer matches the status filter. */
const OpenLoan = createContext<{
  openId: Id<"loans"> | null;
  setOpenId: (id: Id<"loans"> | null) => void;
} | null>(null);

export function LoanRow({ loan, who, error, children }: { loan: Loan; who: string; error?: string | null; children?: React.ReactNode }) {
  const last = loan.automation[0];
  const shared = useContext(OpenLoan);
  const [localOpen, setLocalOpen] = useState(false);
  const open = shared ? shared.openId === loan._id : localOpen;
  const setOpen = (v: boolean) => (shared ? shared.setOpenId(v ? loan._id : null) : setLocalOpen(v));
  return (
    <li className="relative flex flex-wrap items-center justify-between gap-3 p-4 hover:bg-stone-50">
      {/* The whole card opens the detail dialog: the button's ::after covers the
          card. Action buttons sit above it (relative z-10) so they stay clickable
          without being nested inside another button. */}
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        className="flex-1 cursor-pointer space-y-1 text-left after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-emerald-700"
      >
        <span className="block font-medium">
          {loan.toolName} <span className={`ml-1 rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_STYLE[loan.status]}`}>{loan.status}</span>
          {isOverdue(loan) && <span className="ml-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">overdue</span>}
        </span>
        <span className="block text-sm text-stone-500">
          {loan.startDate} → {loan.endDate}
          {who && ` · ${who}`}
        </span>
        {last && (
          <span className="block text-xs text-stone-400" title={new Date(last.at).toLocaleString()}>
            {AUTOMATION_LABELS[last.kind] ?? last.kind} {timeAgo(last.at)}
          </span>
        )}
        <span className="block text-xs font-medium text-emerald-800">View details →</span>
      </button>
      {children && <div className="relative z-10 flex gap-2">{children}</div>}
      <LoanDetailDialog
        loanId={loan._id}
        open={open}
        onClose={() => setOpen(false)}
        actions={
          (children || error) && (
            <>
              {children}
              {error && (
                <p role="alert" className="basis-full text-sm text-red-700">
                  {error}
                </p>
              )}
            </>
          )
        }
      />
    </li>
  );
}

/** Status filters. "Overdue" is approved loans past their end date (they also count as Approved). */
const STATUS_FILTERS: {
  id: string;
  label: string;
  match: (l: Loan) => boolean;
}[] = [
  { id: "all", label: "All", match: () => true },
  { id: "pending", label: "Pending", match: (l) => l.status === "pending" },
  { id: "approved", label: "Approved", match: (l) => l.status === "approved" },
  { id: "overdue", label: "Overdue", match: isOverdue },
  { id: "returned", label: "Returned", match: (l) => l.status === "returned" },
  { id: "rejected", label: "Declined", match: (l) => l.status === "rejected" },
  {
    id: "cancelled",
    label: "Cancelled",
    match: (l) => l.status === "cancelled",
  },
];

function StatusFilter({ loans, value, onChange }: { loans: Loan[]; value: string; onChange: (v: string) => void }) {
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by status">
      {STATUS_FILTERS.map((f) => {
        const count = loans.filter(f.match).length;
        // Hide statuses with nothing in them, but never the one that is selected.
        if (count === 0 && f.id !== "all" && f.id !== value) return null;
        const on = value === f.id;
        return (
          <button
            key={f.id}
            type="button"
            onClick={() => onChange(f.id)}
            aria-pressed={on}
            className={`rounded-full border px-3 py-1 text-sm transition-colors ${
              on ? "border-emerald-700 bg-emerald-700 text-white" : "border-stone-300 bg-white hover:bg-stone-100"
            }`}
          >
            {f.label} <span className={on ? "text-emerald-100" : "text-stone-400"}>{count}</span>
          </button>
        );
      })}
    </div>
  );
}

export function List({ loans, empty, render }: { loans: Loan[] | undefined; empty: string; render: (l: Loan) => React.ReactNode }) {
  const [filter, setFilter] = useState("all");
  const [openId, setOpenId] = useState<Id<"loans"> | null>(null);
  if (loans === undefined) return <p className="text-stone-500">Loading…</p>;
  if (loans.length === 0) return <p className="text-stone-500">{empty}</p>;
  const match = (STATUS_FILTERS.find((f) => f.id === filter) ?? STATUS_FILTERS[0]).match;
  // The loan whose dialog is open stays listed until the dialog is closed.
  const shown = loans.filter((l) => match(l) || l._id === openId);
  return (
    <OpenLoan.Provider value={{ openId, setOpenId }}>
      <div className="space-y-3">
        <StatusFilter loans={loans} value={filter} onChange={setFilter} />
        {shown.length === 0 ? (
          <p className="text-stone-500">Nothing with this status.</p>
        ) : (
          <ul className="divide-y divide-stone-200 overflow-hidden rounded-lg border border-stone-200 bg-white">{shown.map(render)}</ul>
        )}
      </div>
    </OpenLoan.Provider>
  );
}

export function MyRequests() {
  const loans = useQuery(api.loans.myRequests);
  const cancel = useMutation(api.loans.cancel);
  const { busy, error, errorFor, run } = useLoanAction();
  return (
    <div className="space-y-3">
      {error && <p className="text-sm text-red-700">{error}</p>}
      <List
        loans={loans}
        empty="You haven't requested anything yet."
        render={(l) => (
          <LoanRow key={l._id} loan={l} error={errorFor(l._id)} who={`from ${l.lenderName ?? "a neighbor"}${l.lenderTrusted ? " (Trusted Lender)" : ""}`}>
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
  const { busy, error, errorFor, run } = useLoanAction();
  const off = busy !== null;
  return (
    <div className="space-y-3">
      {error && <p className="text-sm text-red-700">{error}</p>}
      <List
        loans={loans}
        empty="No requests for your tools yet."
        render={(l) => (
          <LoanRow key={l._id} loan={l} error={errorFor(l._id)} who={`by ${l.borrowerName ?? "a neighbor"}`}>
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
