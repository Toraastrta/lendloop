"use client";

import { useQuery } from "convex/react";
import { useEffect, useRef } from "react";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { AUTOMATION_LABELS, timeAgo } from "@/lib/format";

export const STATUS_STYLE: Record<string, string> = {
  pending: "bg-stone-100 text-stone-700",
  approved: "bg-emerald-100 text-emerald-800",
  rejected: "bg-red-100 text-red-800",
  returned: "bg-sky-100 text-sky-800",
  cancelled: "bg-stone-100 text-stone-500",
};

const DAY = 86_400_000;
const toUtc = (d: string) => Date.parse(`${d}T00:00:00Z`);
const todayUtc = () => toUtc(new Date().toISOString().slice(0, 10));
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

/** "3 days", plus where today falls relative to the loan. Dates are UTC like the server. */
function timing(start: string, end: string, status: string) {
  const length = Math.round((toUtc(end) - toUtc(start)) / DAY) + 1;
  const today = todayUtc();
  let when = "";
  if (status === "pending" || status === "approved") {
    // Same rule as the server: a pending request can still be approved on its start date.
    if (today < toUtc(start)) when = `starts in ${plural(Math.round((toUtc(start) - today) / DAY), "day")}`;
    else if (today === toUtc(start)) when = "starts today";
    else if (today <= toUtc(end)) when = status === "approved" ? "in progress" : "start date has passed";
    else when = status === "approved" ? `overdue by ${plural(Math.round((today - toUtc(end)) / DAY), "day")}` : "dates have passed";
  }
  return { length: plural(length, "day"), when };
}

const EVENT_LABELS: Record<string, string> = {
  "loan.requested": "new request, to the lender",
  "loan.approved": "approval, to the borrower",
  "loan.rejected": "decline, to the borrower",
  "loan.returned": "return, to the borrower",
  "loan.cancelled": "withdrawal, to the lender",
};

const STATUS_HELP: Record<string, string> = {
  pending: "Waiting for the lender to approve or decline.",
  approved: "Approved. Hand over the tool on the start date.",
  rejected: "Declined. Nothing more to do.",
  returned: "The lender marked the tool as returned.",
  cancelled: "The borrower withdrew this request.",
};

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs font-medium uppercase tracking-wide text-stone-500">{label}</dt>
      <dd className="mt-0.5 text-sm text-stone-900">{children}</dd>
    </div>
  );
}

export function LoanDetailDialog({
  loanId,
  open,
  onClose,
  actions,
}: {
  loanId: Id<"loans">;
  open: boolean;
  onClose: () => void;
  actions?: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  // Only fetched while the dialog is open.
  const loan = useQuery(api.loans.detail, open ? { loanId } : "skip");

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      // Click on the backdrop (the dialog element itself, outside the panel) closes it.
      onClick={(e) => e.target === e.currentTarget && onClose()}
      aria-labelledby={`loan-${loanId}-title`}
      className="m-auto w-[min(32rem,calc(100vw-2rem))] rounded-xl border border-stone-200 p-0 shadow-xl backdrop:bg-stone-900/40"
    >
      <div className="space-y-5 p-5">
        {loan === undefined ? (
          <p className="text-stone-500">Loading…</p>
        ) : (
          <DetailBody loan={loan} actions={actions} />
        )}
        <div className="flex justify-end border-t border-stone-100 pt-4">
          <button type="button" onClick={onClose} className="rounded-md border border-stone-300 bg-white px-3 py-1 text-sm font-medium">
            Close
          </button>
        </div>
      </div>
    </dialog>
  );
}

type Detail = NonNullable<ReturnType<typeof useQuery<typeof api.loans.detail>>>;

function DetailBody({ loan, actions }: { loan: Detail; actions?: React.ReactNode }) {
  const t = timing(loan.startDate, loan.endDate, loan.status);
  const overdue = t.when.startsWith("overdue");
  const lender =
    loan.viewer === "lender"
      ? "You"
      : (loan.lenderName ?? "Hidden until the request is approved") + (loan.lenderTrusted ? " (Trusted Lender)" : "");
  const borrower = loan.viewer === "borrower" ? "You" : (loan.borrowerName ?? "A neighbor");

  return (
    <>
      <div className="space-y-1">
        <h2 id={`loan-${loan._id}-title`} className="flex flex-wrap items-center gap-2 text-lg font-semibold">
          {loan.toolName}
          <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_STYLE[loan.status]}`}>{loan.status}</span>
          {overdue && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">overdue</span>}
        </h2>
        <p className="text-sm text-stone-600">{STATUS_HELP[loan.status]}</p>
      </div>

      <dl className="grid grid-cols-2 gap-4 rounded-lg bg-stone-50 p-4">
        <Field label="Dates">
          {loan.startDate} → {loan.endDate}
        </Field>
        <Field label="Length">
          {t.length}
          {t.when && <span className={overdue ? "text-amber-800" : "text-stone-500"}> · {t.when}</span>}
        </Field>
        <Field label="Borrower">{borrower}</Field>
        <Field label="Lender">{lender}</Field>
        <Field label="Requested">
          <span title={new Date(loan.requestedAt).toLocaleString()}>{timeAgo(loan.requestedAt)}</span>
        </Field>
        <Field label="Last update">
          <span title={new Date(loan.updatedAt).toLocaleString()}>{timeAgo(loan.updatedAt)}</span>
        </Field>
      </dl>

      <section className="space-y-1">
        <h3 className="text-sm font-semibold">Tool</h3>
        {loan.tool ? (
          <>
            <p className="text-sm text-stone-600">
              {loan.tool.category} · {loan.tool.condition}
            </p>
            {loan.tool.description && <p className="whitespace-pre-line text-sm text-stone-800">{loan.tool.description}</p>}
          </>
        ) : (
          <p className="text-sm text-stone-500">This listing has been removed.</p>
        )}
      </section>

      <section className="space-y-2">
        <h3 className="text-sm font-semibold">Automation history</h3>
        {loan.history.length === 0 ? (
          <p className="text-sm text-stone-500">No notifications or reminders yet.</p>
        ) : (
          <ol className="space-y-1.5 border-l border-stone-200 pl-4">
            {loan.history.map((e, i) => (
              <li key={i} className="text-sm">
                <span className={e.kind.endsWith("failed") ? "text-red-700" : "text-stone-800"}>{AUTOMATION_LABELS[e.kind] ?? e.kind}</span>
                {e.event && <span className="text-stone-600"> · {EVENT_LABELS[e.event] ?? e.event}</span>}
                {e.noEmail && <span className="text-stone-600"> (no email on file)</span>}{" "}
                <span className="text-stone-500" title={new Date(e.at).toLocaleString()}>
                  {timeAgo(e.at)}
                </span>
              </li>
            ))}
          </ol>
        )}
      </section>

      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </>
  );
}
