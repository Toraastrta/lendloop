"use client";

import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { DayPicker, type DateRange } from "react-day-picker";
import "react-day-picker/style.css";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { errorMessage } from "@/lib/format";
import { ToolPhoto } from "../ToolPhoto";

const MAX_NIGHTS = 60; // same rule as checkLoanDates on the server

// The calendar works in local calendar days; the server stores "YYYY-MM-DD".
const toIso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const fromIso = (s: string) => {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
};
// The server decides "today" in UTC, so the earliest pickable day is the UTC date.
const firstPickable = () => fromIso(new Date().toISOString().slice(0, 10));
const SHORT = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });
const dayCount = (r: DateRange) => (r.from && r.to ? Math.round((r.to.getTime() - r.from.getTime()) / 86_400_000) + 1 : 0);

export function ToolDetailBody({ toolId, onRequested }: { toolId: Id<"tools">; onRequested: () => void }) {
  const tool = useQuery(api.tools.detail, { toolId });
  const request = useMutation(api.loans.request);
  const [range, setRange] = useState<DateRange | undefined>();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (tool === undefined) return <p className="p-5 text-stone-500">Loading…</p>;
  if (tool === null)
    return (
      <p id="tool-detail-title" className="p-5 text-stone-600">
        This listing is no longer available.
      </p>
    );

  async function submit() {
    if (!range?.from || !range.to) return;
    setBusy(true);
    setError(null);
    try {
      await request({ toolId, startDate: toIso(range.from), endDate: toIso(range.to) });
      onRequested();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const booked = tool.booked.map((b) => ({ from: fromIso(b.startDate), to: fromIso(b.endDate) }));
  const days = range ? dayCount(range) : 0;

  return (
    <div className="space-y-5 p-5">
      <div className="flex gap-4">
        <ToolPhoto url={tool.photoUrl} name={tool.name} category={tool.category} className="h-16 w-20 shrink-0 rounded-md" />
        <div className="min-w-0 space-y-1">
          <h2 id="tool-detail-title" className="flex flex-wrap items-center gap-2 text-lg font-semibold">
            {tool.name}
            {tool.trustedLender && (
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">Trusted Lender</span>
            )}
          </h2>
          <p className="text-sm text-stone-500">
            {tool.category} · {tool.condition}
          </p>
        </div>
      </div>
      {tool.description && <p className="whitespace-pre-line text-sm text-stone-800">{tool.description}</p>}

      {tool.booked.length > 0 && (
        <section className="space-y-1">
          <h3 className="text-sm font-semibold">Already booked</h3>
          <ul className="flex flex-wrap gap-1.5">
            {tool.booked.map((b, i) => (
              <li key={i} className="rounded-full bg-stone-100 px-2 py-0.5 text-xs text-stone-600">
                {b.untilReturned ? "On loan until returned" : `${SHORT.format(booked[i].from)} – ${SHORT.format(booked[i].to)}`}
              </li>
            ))}
          </ul>
        </section>
      )}

      {tool.isMine ? (
        <p className="text-sm text-stone-500">This is your listing.</p>
      ) : tool.hasPendingRequest ? (
        <p className="text-sm text-stone-600">You already have a pending request for this tool. You can withdraw it in My requests.</p>
      ) : (
        <section className="space-y-3">
          <h3 className="text-sm font-semibold">Pick your dates</h3>
          <div
            className="flex justify-center rounded-lg border border-stone-200"
            style={
              {
                "--rdp-accent-color": "#047857",
                "--rdp-accent-background-color": "#d1fae5",
                "--rdp-day-height": "2.25rem",
                "--rdp-day-width": "2.25rem",
                "--rdp-day_button-height": "2.1rem",
                "--rdp-day_button-width": "2.1rem",
              } as React.CSSProperties
            }
          >
            <DayPicker
              mode="range"
              selected={range}
              onSelect={setRange}
              // Past days, booked days and ranges over 60 nights can't be picked;
              // a range that would cross a booked day starts over.
              disabled={[{ before: firstPickable() }, ...booked]}
              excludeDisabled
              max={MAX_NIGHTS}
              startMonth={firstPickable()}
              modifiers={{ booked }}
              modifiersClassNames={{ booked: "line-through" }}
            />
          </div>
          <p className="text-center text-sm text-stone-600" aria-live="polite">
            {!range?.from
              ? "Click a start day, then an end day."
              : !range.to
                ? `From ${SHORT.format(range.from)}: now pick the last day.`
                : `${SHORT.format(range.from)} – ${SHORT.format(range.to)} · ${days} day${days === 1 ? "" : "s"}`}
          </p>
          {error && <p className="text-sm text-red-700">{error}</p>}
          <div className="flex justify-end">
            <button
              type="button"
              disabled={!range?.from || !range.to || busy}
              onClick={submit}
              className="rounded-md bg-emerald-700 px-4 py-1.5 text-sm font-medium text-white hover:bg-emerald-800 disabled:opacity-50"
            >
              {busy ? "Sending…" : "Request these dates"}
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
