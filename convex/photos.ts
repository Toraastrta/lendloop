import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { action, internalMutation, internalQuery, mutation, type MutationCtx } from "./_generated/server";
import { forbidden, requireUser } from "./lib/auth";
import { inspectJpeg } from "./lib/photo";

/**
 * Listing photos. Flow: generateUploadUrl → the browser POSTs a re-encoded
 * JPEG to Convex storage → setPhoto checks the stored bytes and attaches it.
 * Photos are shown to signed-in members only, like the description.
 */

export const generateUploadUrl = mutation({
  args: {},
  handler: async (ctx) => {
    await requireUser(ctx);
    return await ctx.storage.generateUploadUrl();
  },
});

/** Owner check + "is this file already used by a listing?", from an action. */
export const ownerAndUse = internalQuery({
  args: { toolId: v.id("tools"), storageId: v.id("_storage"), tokenIdentifier: v.string() },
  handler: async (ctx, { toolId, storageId, tokenIdentifier }) => {
    const user = await ctx.db.query("users").withIndex("by_token", (q) => q.eq("tokenIdentifier", tokenIdentifier)).unique();
    const tool = await ctx.db.get(toolId);
    const inUse = await ctx.db.query("tools").withIndex("by_photo", (q) => q.eq("photoId", storageId)).first();
    return { exists: tool !== null, isOwner: Boolean(user && tool && tool.ownerId === user._id), inUse: inUse !== null };
  },
});

export const setPhoto = action({
  args: { toolId: v.id("tools"), storageId: v.id("_storage") },
  handler: async (ctx, { toolId, storageId }) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new ConvexError("UNAUTHENTICATED");
    const check = await ctx.runQuery(internal.photos.ownerAndUse, { toolId, storageId, tokenIdentifier: identity.tokenIdentifier });
    if (!check.exists) throw new ConvexError("NOT_FOUND");
    // A file already attached to a listing is never touched here. Otherwise
    // anyone could pass someone else's photo id, fail the check on purpose,
    // and get that photo deleted.
    if (check.inUse) throw new ConvexError("FORBIDDEN");
    if (!check.isOwner) forbidden();

    const blob = await ctx.storage.get(storageId);
    if (!blob) throw new ConvexError("NOT_FOUND");
    const problem = inspectJpeg(new Uint8Array(await blob.arrayBuffer()));
    if (problem) {
      await ctx.storage.delete(storageId); // our caller's own fresh upload
      throw new ConvexError(problem);
    }
    await ctx.runMutation(internal.photos.attach, { toolId, storageId, tokenIdentifier: identity.tokenIdentifier });
  },
});

/** Re-checks inside the transaction, swaps the photo and deletes the old file. */
export const attach = internalMutation({
  args: { toolId: v.id("tools"), storageId: v.id("_storage"), tokenIdentifier: v.string() },
  handler: async (ctx, { toolId, storageId, tokenIdentifier }) => {
    const user = await ctx.db.query("users").withIndex("by_token", (q) => q.eq("tokenIdentifier", tokenIdentifier)).unique();
    const tool = await ctx.db.get(toolId);
    if (!tool) throw new ConvexError("NOT_FOUND");
    if (!user || tool.ownerId !== user._id) forbidden();
    const inUse = await ctx.db.query("tools").withIndex("by_photo", (q) => q.eq("photoId", storageId)).first();
    if (inUse) throw new ConvexError("FORBIDDEN");
    if (tool.photoId) await ctx.storage.delete(tool.photoId);
    await ctx.db.patch(toolId, { photoId: storageId });
  },
});

export const removePhoto = mutation({
  args: { toolId: v.id("tools") },
  handler: async (ctx, { toolId }) => {
    const me = await requireUser(ctx);
    const tool = await ctx.db.get(toolId);
    if (!tool) throw new ConvexError("NOT_FOUND");
    if (tool.ownerId !== me._id) forbidden();
    await deletePhoto(ctx, tool.photoId);
    await ctx.db.patch(toolId, { photoId: undefined });
  },
});

export async function deletePhoto(ctx: MutationCtx, photoId: Id<"_storage"> | undefined) {
  if (photoId && (await ctx.db.system.get(photoId))) await ctx.storage.delete(photoId);
}

export const ORPHAN_AFTER_MS = 60 * 60_000;

export const ORPHAN_PAGE_SIZE = 200;

/** Uploads that were never attached (closed tab, rejected later) are deleted
 *  after an hour. Storage holds listing photos only, so "not referenced by a
 *  listing" means orphaned. Files are walked oldest first one page at a time;
 *  each page schedules the next, so attached photos piling up at the front
 *  can't hide newer orphans behind them. Returns the count for this page. */
export const cleanupOrphans = internalMutation({
  args: { cursor: v.optional(v.string()) },
  handler: async (ctx, { cursor }) => {
    const cutoff = Date.now() - ORPHAN_AFTER_MS;
    const page = await ctx.db.system.query("_storage").order("asc").paginate({ cursor: cursor ?? null, numItems: ORPHAN_PAGE_SIZE });
    let deleted = 0;
    let reachedRecent = false;
    for (const f of page.page) {
      if (f._creationTime > cutoff) {
        reachedRecent = true;
        break;
      }
      const used = await ctx.db.query("tools").withIndex("by_photo", (q) => q.eq("photoId", f._id)).first();
      if (!used) {
        await ctx.storage.delete(f._id);
        deleted++;
      }
    }
    if (!reachedRecent && !page.isDone) {
      await ctx.scheduler.runAfter(0, internal.photos.cleanupOrphans, { cursor: page.continueCursor });
    }
    if (deleted) console.log(`[photos] deleted ${deleted} unattached uploads`);
    return deleted;
  },
});
