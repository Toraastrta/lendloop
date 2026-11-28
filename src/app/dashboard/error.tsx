"use client"; // Error boundaries must be Client Components

import { useEffect } from "react";

/** Last-resort fallback for the dashboard: a query that throws (for example
 *  after a record was deleted elsewhere) shows this instead of a blank page. */
export default function DashboardError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <main className="mx-auto max-w-md space-y-3 p-8 text-center">
      <h1 className="text-lg font-semibold">Something went wrong</h1>
      <p className="text-sm text-stone-600">The page hit an unexpected error. Your data is safe.</p>
      <button type="button" onClick={() => retry()} className="rounded-md bg-emerald-700 px-4 py-1.5 text-sm font-medium text-white hover:bg-emerald-800">
        Try again
      </button>
    </main>
  );
}
