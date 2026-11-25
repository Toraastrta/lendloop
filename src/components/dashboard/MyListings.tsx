"use client";

import { useMutation, useQuery } from "convex/react";
import { useRef, useState } from "react";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { CATEGORIES } from "../../../convex/lib/validate";
import { errorMessage } from "@/lib/format";
import { usePhotoUpload } from "@/lib/photo-upload";
import { ToolPhoto } from "../ToolPhoto";

const PHOTO_NOTE = "Location and camera data are removed before upload.";

/** The list of your tools. Adding one happens in the "+ List a tool" dialog (see Dashboard). */
export function MyListings({ onAdd }: { onAdd: () => void }) {
  const tools = useQuery(api.tools.myListings);
  const remove = useMutation(api.tools.remove);
  const [error, setError] = useState<string | null>(null);

  async function onRemove(toolId: Id<"tools">) {
    if (!confirm("Delete this listing? Pending requests will be declined.")) return;
    try {
      await remove({ toolId });
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  return (
    <section className="space-y-6">
      {error && <p className="text-sm text-red-700">{error}</p>}
      {tools === undefined ? (
        <p className="text-stone-500">Loading…</p>
      ) : tools.length === 0 ? (
        <div className="space-y-3 rounded-lg border border-dashed border-stone-300 p-8 text-center">
          <p className="text-stone-500">You haven&apos;t listed any tools yet.</p>
          <button type="button" onClick={onAdd} className="rounded-md bg-emerald-700 px-4 py-1.5 text-sm font-medium text-white hover:bg-emerald-800">
            + List your first tool
          </button>
        </div>
      ) : (
        <ul className="divide-y divide-stone-200 rounded-lg border border-stone-200 bg-white">
          {tools.map((t) => (
            <li key={t._id} className="flex flex-wrap items-center gap-4 p-4">
              <ToolPhoto url={t.photoUrl} name={t.name} category={t.category} className="h-16 w-20 shrink-0 rounded-md" />
              <div className="min-w-0 flex-1">
                <p className="font-medium">{t.name}</p>
                <p className="text-sm text-stone-500">
                  {t.category} · {t.condition}
                </p>
                <PhotoControls toolId={t._id} hasPhoto={Boolean(t.photoUrl)} />
              </div>
              <button type="button" onClick={() => onRemove(t._id)} className="text-sm text-red-700 hover:underline">
                Delete
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function PhotoControls({ toolId, hasPhoto }: { toolId: Id<"tools">; hasPhoto: boolean }) {
  const upload = usePhotoUpload();
  const removePhoto = useMutation(api.photos.removePhoto);
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  const link = "text-xs font-medium text-emerald-800 hover:underline disabled:opacity-50";
  return (
    <div className="mt-1 flex flex-wrap items-center gap-3">
      <input
        ref={input}
        type="file"
        accept="image/*"
        className="sr-only"
        aria-label={hasPhoto ? "Change photo" : "Add photo"}
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void run(() => upload(toolId, file));
        }}
      />
      <button type="button" disabled={busy} className={link} onClick={() => input.current?.click()}>
        {busy ? "Working…" : hasPhoto ? "Change photo" : "Add photo"}
      </button>
      {hasPhoto && (
        <button type="button" disabled={busy} className={`${link} text-stone-500`} onClick={() => run(() => removePhoto({ toolId }))}>
          Remove photo
        </button>
      )}
      {error && <span className="text-xs text-red-700">{error}</span>}
    </div>
  );
}

export function NewToolForm({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const create = useMutation(api.tools.create);
  const upload = usePhotoUpload();
  const [form, setForm] = useState({ name: "", category: CATEGORIES[0] as string, condition: "Good", description: "" });
  const [photo, setPhoto] = useState<File | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const toolId = await create(form);
      if (photo) {
        try {
          await upload(toolId, photo);
        } catch (err) {
          // The listing exists; say so instead of hiding it behind an error.
          // The listing exists: say so and keep the dialog open instead of hiding the error.
          setError(`Listing added, but the photo wasn't: ${errorMessage(err)} You can add one from My listings.`);
          setForm({ ...form, name: "", description: "" });
          setPhoto(null);
          if (fileInput.current) fileInput.current.value = "";
          return;
        }
      }
      onDone();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const input = "rounded border border-stone-300 px-2 py-1.5";
  return (
    <form onSubmit={submit} className="grid gap-3 p-5 sm:grid-cols-2">
      <h2 id="new-tool-title" className="text-lg font-semibold sm:col-span-2">
        List a tool
      </h2>
      <label className="flex flex-col gap-1 text-sm">
        Name
        <input className={input} maxLength={80} required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        Category
        <select className={input} value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
          {CATEGORIES.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-sm">
        Condition
        <input className={input} maxLength={40} required value={form.condition} onChange={(e) => setForm({ ...form, condition: e.target.value })} />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        Photo (optional)
        <input
          ref={fileInput}
          type="file"
          accept="image/*"
          className="text-sm file:mr-2 file:rounded file:border file:border-stone-300 file:bg-white file:px-2 file:py-1 file:text-sm"
          onChange={(e) => setPhoto(e.target.files?.[0] ?? null)}
        />
        <span className="text-xs text-stone-500">{PHOTO_NOTE}</span>
      </label>
      <label className="flex flex-col gap-1 text-sm sm:col-span-2">
        Short description
        <textarea className={input} maxLength={500} rows={2} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
      </label>
      {error && <p className="text-sm text-red-700 sm:col-span-2">{error}</p>}
      <div className="flex justify-end gap-2 border-t border-stone-100 pt-4 sm:col-span-2">
        <button type="button" onClick={onCancel} className="rounded-md border border-stone-300 bg-white px-3 py-1.5 text-sm font-medium">
          Cancel
        </button>
        <button disabled={busy} className="rounded-md bg-emerald-700 px-4 py-1.5 text-sm font-medium text-white hover:bg-emerald-800 disabled:opacity-50">
          {busy ? "Adding…" : "Add listing"}
        </button>
      </div>
    </form>
  );
}
