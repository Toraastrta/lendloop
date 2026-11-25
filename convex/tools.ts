import { ConvexError, v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { currentUser, forbidden, requireUser } from "./lib/auth";
import { checkCategory, cleanText, todayUtc } from "./lib/validate";
import { setLoanStatus } from "./loans";
import { deletePhoto } from "./photos";

/** Public, unauthenticated catalog. Returns name + category only:
 *  no owner id, no owner name, no description. */
export const listPublic = query({
  args: { category: v.optional(v.string()) },
  handler: async (ctx, { category }) => {
    const tools = category
      ? await ctx.db.query("tools").withIndex("by_category", (q) => q.eq("category", category)).take(200)
      : await ctx.db.query("tools").order("desc").take(200);
    return tools.map((t) => ({ _id: t._id, name: t.name, category: t.category }));
  },
});

/** Signed-in catalog: adds condition/description and a Trusted Lender
 *  badge, but still not the owner's identity. */
export const listForMembers = query({
  args: { category: v.optional(v.string()) },
  handler: async (ctx, { category }) => {
    const me = await currentUser(ctx);
    if (!me) return [];
    const tools = category
      ? await ctx.db.query("tools").withIndex("by_category", (q) => q.eq("category", category)).take(200)
      : await ctx.db.query("tools").order("desc").take(200);
    return await Promise.all(
      tools.map(async (t) => {
        const owner = await ctx.db.get(t.ownerId);
        return {
          _id: t._id,
          name: t.name,
          category: t.category,
          condition: t.condition,
          description: t.description,
          photoUrl: t.photoId ? await ctx.storage.getUrl(t.photoId) : null,
          isMine: t.ownerId === me._id,
          trustedLender: owner?.trustedLender ?? false,
        };
      }),
    );
  },
});

export const myListings = query({
  args: {},
  handler: async (ctx) => {
    const me = await currentUser(ctx);
    if (!me) return [];
    const tools = await ctx.db.query("tools").withIndex("by_owner", (q) => q.eq("ownerId", me._id)).take(200);
    return await Promise.all(
      tools.map(async ({ photoId, ...t }) => ({ ...t, photoUrl: photoId ? await ctx.storage.getUrl(photoId) : null })),
    );
  },
});

const toolFields = {
  name: v.string(),
  category: v.string(),
  condition: v.string(),
  description: v.string(),
};

function clean(args: { name: string; category: string; condition: string; description: string }) {
  return {
    name: cleanText(args.name, "name", 80),
    category: checkCategory(args.category),
    condition: cleanText(args.condition, "condition", 40),
    description: cleanText(args.description, "description", 500, 0),
  };
}

export const create = mutation({
  args: toolFields,
  handler: async (ctx, args) => {
    const me = await requireUser(ctx);
    return await ctx.db.insert("tools", { ownerId: me._id, ...clean(args) });
  },
});

export const update = mutation({
  args: { toolId: v.id("tools"), ...toolFields },
  handler: async (ctx, { toolId, ...rest }) => {
    const me = await requireUser(ctx);
    const tool = await ctx.db.get(toolId);
    if (!tool) throw new ConvexError("NOT_FOUND");
    // Editing is owner-only; admins may delete but not rewrite listings.
    if (tool.ownerId !== me._id) forbidden();
    await ctx.db.patch(toolId, clean(rest));
  },
});

export const remove = mutation({
  args: { toolId: v.id("tools") },
  handler: async (ctx, { toolId }) => {
    const me = await requireUser(ctx);
    const tool = await ctx.db.get(toolId);
    if (!tool) throw new ConvexError("NOT_FOUND");
    if (tool.ownerId !== me._id && me.role !== "admin") forbidden();

    // Pending requests and approved loans that have not started yet are
    // declined (and notified). A loan already in progress stays approved:
    // the borrower has the tool and still needs to return it. History is
    // kept via the toolName snapshot.
    const today = todayUtc();
    const loans = await ctx.db.query("loans").withIndex("by_tool", (q) => q.eq("toolId", toolId)).take(500);
    for (const loan of loans) {
      const futureApproved = loan.status === "approved" && loan.startDate > today;
      if (loan.status === "pending" || futureApproved) {
        await setLoanStatus(ctx, loan, "rejected", { listingDeleted: true });
      }
    }
    await deletePhoto(ctx, tool.photoId);
    await ctx.db.delete(toolId);
  },
});
