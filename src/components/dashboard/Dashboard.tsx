"use client";

import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { useEffect, useState } from "react";
import { api } from "../../../convex/_generated/api";
import { errorMessage } from "@/lib/format";
import { AdminPanel } from "./AdminPanel";
import { BrowseTools } from "./BrowseTools";
import { IncomingRequests, MyRequests } from "./LoanLists";
import { Modal } from "../Modal";
import { MyListings, NewToolForm } from "./MyListings";

const TABS = [
  { id: "browse", label: "Browse" },
  { id: "listings", label: "My listings" },
  { id: "requests", label: "My requests" },
  { id: "incoming", label: "Incoming requests" },
  { id: "admin", label: "Admin" },
] as const;
type TabId = (typeof TABS)[number]["id"];

export function Dashboard() {
  const { isAuthenticated, isLoading } = useConvexAuth();
  const store = useMutation(api.users.store);
  const [ready, setReady] = useState(false);
  const [storeError, setStoreError] = useState<string | null>(null);
  const [tab, setTab] = useState<TabId>("browse");
  const [adding, setAdding] = useState(false);
  const me = useQuery(api.users.me, ready ? {} : "skip");

  // Create/refresh our user row from the verified JWT after sign-in.
  useEffect(() => {
    if (!isAuthenticated) return;
    store({})
      .then(() => setReady(true))
      .catch((e) => setStoreError(errorMessage(e)));
  }, [isAuthenticated, store]);

  if (storeError) {
    return (
      <p className="text-red-700">
        Couldn&apos;t load your account: {storeError}{" "}
        <button type="button" className="underline" onClick={() => location.reload()}>
          Try again
        </button>
      </p>
    );
  }
  if (isLoading || (isAuthenticated && !me)) return <p className="text-stone-500">Loading…</p>;
  if (!isAuthenticated) return <p className="text-stone-500">Please sign in to use the dashboard.</p>;
  if (!me) return null;

  const tabs = TABS.filter((t) => t.id !== "admin" || me.role === "admin");
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="flex flex-wrap items-center gap-2 text-2xl font-semibold">
          Hi, {me.name}
          {me.role === "admin" && <span className="rounded-full bg-stone-100 px-2 py-0.5 text-xs font-medium text-stone-600">Admin</span>}
          {me.trustedLender && (
            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">Trusted Lender</span>
          )}
        </h1>
        <button
          type="button"
          onClick={() => setAdding(true)}
          aria-haspopup="dialog"
          className="rounded-md bg-emerald-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-800"
        >
          <span aria-hidden>+</span> List a tool
        </button>
      </div>
      <Modal open={adding} onClose={() => setAdding(false)} labelledBy="new-tool-title">
        <NewToolForm
          onCancel={() => setAdding(false)}
          onDone={() => {
            setAdding(false);
            setTab("listings"); // show the new listing where its photo can be managed
          }}
        />
      </Modal>
      {!me.hasEmail && (
        <p role="status" className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          Your account has no email address, so you won&apos;t get notifications or reminders. Add one in your account settings
          (user menu, top right), then sign out and back in.
        </p>
      )}
      <div role="tablist" className="flex flex-wrap gap-1 border-b border-stone-200">
        {tabs.map((t) => (
          <button
            key={t.id}
            role="tab"
            type="button"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${
              tab === t.id ? "border-emerald-700 text-emerald-800" : "border-transparent text-stone-500 hover:text-stone-800"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div role="tabpanel">
        {tab === "browse" && <BrowseTools />}
        {tab === "listings" && <MyListings onAdd={() => setAdding(true)} />}
        {tab === "requests" && <MyRequests />}
        {tab === "incoming" && <IncomingRequests />}
        {tab === "admin" && me.role === "admin" && <AdminPanel />}
      </div>
    </div>
  );
}
