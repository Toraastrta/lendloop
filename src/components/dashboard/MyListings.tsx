"use client";

import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useRef, useState } from "react";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { CATEGORIES } from "../../../convex/lib/validate";
import { errorMessage } from "@/lib/format";
import { usePhotoUpload } from "@/lib/photo-upload";
import { Modal } from "../Modal";
import { ToolPhoto } from "../ToolPhoto";

const PHOTO_NOTE = "Location and camera data are removed before upload.";

type Listing = FunctionReturnType<typeof api.tools.myListings>[number];

/** Your tools: edit or delete each one. Adding happens in the "+ List a tool" dialog (see Dashboard). */
export function MyListings({ onAdd }: { onAdd: () => void }) {
  const tools = useQuery(api.tools.myListings);
  const remove = useMutation(api.tools.remove);
  const [editingId, setEditingId] = useState<Id<"tools"> | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Read from the live query so the dialog shows a new photo as soon as it is attached.
  const editing = tools?.find((t) => t._id === editingId) ?? null;

  async function onRemove(toolId: Id<"tools">) {
    if (!confirm("Delete this listing? Pending requests will be declined.")) return;
    try {
      await remove({ toolId });
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  const action = "rounded-md border px-3 py-1 text-sm font-medium";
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
                {t.description && <p className="truncate text-sm text-stone-600">{t.description}</p>}
              </div>
              <div className="flex gap-2">
                <button type="button" onClick={() => setEditingId(t._id)} aria-haspopup="dialog" className={`${action} border-stone-300 bg-white`}>
                  Edit
                </button>
                <button type="button" onClick={() => onRemove(t._id)} className={`${action} border-transparent text-red-700 hover:bg-red-50`}>
                  Delete
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <Modal open={editing !== null} onClose={() => setEditingId(null)} labelledBy="tool-form-title">
        {editing && <ToolForm tool={editing} onDone={() => setEditingId(null)} onCancel={() => setEditingId(null)} />}
      </Modal>
    </section>
  );
}

/** Photo changes apply immediately (each is its own upload + server check). */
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

  const btn = "rounded-md border border-stone-300 bg-white px-3 py-1 text-sm font-medium disabled:opacity-50";
  return (
    <div className="flex flex-wrap items-center gap-2">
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
      <button type="button" disabled={busy} className={btn} onClick={() => input.current?.click()}>
        {busy ? "Working…" : hasPhoto ? "Change photo" : "Add photo"}
      </button>
      {hasPhoto && (
        <button type="button" disabled={busy} className={`${btn} text-stone-600`} onClick={() => run(() => removePhoto({ toolId }))}>
          Remove photo
        </button>
      )}
      {error && <span className="w-full text-xs text-red-700">{error}</span>}
    </div>
  );
}

/** New listing (no `tool`) or edit an existing one. */
export function ToolForm({ tool, onDone, onCancel }: { tool?: Listing; onDone: () => void; onCancel: () => void }) {
  const create = useMutation(api.tools.create);
  const update = useMutation(api.tools.update);
  const upload = usePhotoUpload();
  const [form, setForm] = useState({
    name: tool?.name ?? "",
    category: tool?.category ?? (CATEGORIES[0] as string),
    condition: tool?.condition ?? "Good",
    description: tool?.description ?? "",
  });
  const [photo, setPhoto] = useState<File | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (tool) {
        await update({ toolId: tool._id, ...form });
        onDone();
        return;
      }
      const toolId = await create(form);
      if (photo) {
        try {
          await upload(toolId, photo);
        } catch (err) {
          // The listing exists: say so and keep the dialog open instead of hiding the error.
          setError(`Listing added, but the photo wasn't: ${errorMessage(err)} You can add one with Edit in My listings.`);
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
      <h2 id="tool-form-title" className="text-lg font-semibold sm:col-span-2">
        {tool ? "Edit listing" : "List a tool"}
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
      {tool ? (
        <div className="flex flex-col gap-1 text-sm">
          Photo
          <div className="flex items-center gap-3">
            <ToolPhoto url={tool.photoUrl} name={tool.name} category={tool.category} className="h-14 w-16 shrink-0 rounded-md" />
            <PhotoControls toolId={tool._id} hasPhoto={Boolean(tool.photoUrl)} />
          </div>
          <span className="text-xs text-stone-500">Photo changes apply right away. {PHOTO_NOTE}</span>
        </div>
      ) : (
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
      )}
      <label className="flex flex-col gap-1 text-sm sm:col-span-2">
        Short description
        <textarea className={input} maxLength={500} rows={3} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
      </label>
      {tool && (
        <p className="text-xs text-stone-500 sm:col-span-2">
          Existing requests and loans keep the name they were made under, so a borrower always sees what they asked for.
        </p>
      )}
      {error && <p className="text-sm text-red-700 sm:col-span-2">{error}</p>}
      <div className="flex justify-end gap-2 border-t border-stone-100 pt-4 sm:col-span-2">
        <button type="button" onClick={onCancel} className="rounded-md border border-stone-300 bg-white px-3 py-1.5 text-sm font-medium">
          Cancel
        </button>
        <button disabled={busy} className="rounded-md bg-emerald-700 px-4 py-1.5 text-sm font-medium text-white hover:bg-emerald-800 disabled:opacity-50">
          {busy ? (tool ? "Saving…" : "Adding…") : tool ? "Save changes" : "Add listing"}
        </button>
      </div>
    </form>
  );
}
