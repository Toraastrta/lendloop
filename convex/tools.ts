import { ConvexError, v } from "convex/values";
import { internalMutation, mutation, query, type QueryCtx } from "./_generated/server";
import { currentUser, forbidden, requireAdmin, requireUser } from "./lib/auth";
import { busyUntil, checkCategory, cleanText, OPEN_ENDED, todayUtc } from "./lib/validate";
import { setLoanStatus } from "./loans";
import { deletePhoto } from "./photos";

const MAX_QUERY = 80;

/** Catalog lookup: full-text search when there is a query, otherwise newest
 *  first. `field` decides what the search may look at (see schema). */
async function findTools(ctx: QueryCtx, field: "name" | "searchText", q: string | undefined, category: string | undefined) {
  const text = (q ?? "").trim().slice(0, MAX_QUERY);
  if (text) {
    const index = field === "name" ? "search_name" : "search_text";
    return await ctx.db
      .query("tools")
      .withSearchIndex(index, (s) => {
        const base = field === "name" ? s.search("name", text) : s.search("searchText", text);
        return category ? base.eq("category", category) : base;
      })
      .take(50);
  }
  return category
    ? await ctx.db.query("tools").withIndex("by_category", (x) => x.eq("category", category)).take(200)
    : await ctx.db.query("tools").order("desc").take(200);
}

const searchText = (t: { name: string; description: string }) => `${t.name} ${t.description}`;

/** Public, unauthenticated catalog. Returns name + category only:
 *  no owner id, no owner name, no description. Search matches names only. */
export const listPublic = query({
  args: { category: v.optional(v.string()), q: v.optional(v.string()) },
  handler: async (ctx, { category, q }) => {
    const tools = await findTools(ctx, "name", q, category);
    return tools.map((t) => ({ _id: t._id, name: t.name, category: t.category }));
  },
});

/** Signed-in catalog: adds condition/description and a Trusted Lender
 *  badge, but still not the owner's identity. */
export const listForMembers = query({
  args: { category: v.optional(v.string()), q: v.optional(v.string()) },
  handler: async (ctx, { category, q }) => {
    const me = await currentUser(ctx);
    if (!me) return [];
    // Members may search descriptions too.
    const tools = await findTools(ctx, "searchText", q, category);
    const today = todayUtc();
    return await Promise.all(
      tools.map(async (t) => {
        const owner = await ctx.db.get(t.ownerId);
        const loans = await ctx.db.query("loans").withIndex("by_tool", (q) => q.eq("toolId", t._id)).take(500);
        // On loan today: an approved loan has started and is not returned
        // (an overdue loan counts until the lender marks it returned).
        const onLoan = loans.some((l) => l.status === "approved" && l.startDate <= today);
        return {
          _id: t._id,
          name: t.name,
          category: t.category,
          condition: t.condition,
          description: t.description,
          photoUrl: t.photoId ? await ctx.storage.getUrl(t.photoId) : null,
          isMine: t.ownerId === me._id,
          trustedLender: owner?.trustedLender ?? false,
          availability: onLoan ? ("on_loan" as const) : ("available" as const),
        };
      }),
    );
  },
});

/** One listing for the Browse detail dialog (members only). Still no owner
 *  identity. Booked dates are approved loans not yet returned, as date
 *  ranges only, so borrowers can pick free dates; who borrows is not shown. */
export const detail = query({
  args: { toolId: v.id("tools") },
  handler: async (ctx, { toolId }) => {
    const me = await requireUser(ctx);
    const t = await ctx.db.get(toolId);
    // Null, not an error: the listing can be deleted while someone has the
    // dialog open, and a throwing query would take the whole page down.
    if (!t) return null;
    const owner = await ctx.db.get(t.ownerId);
    const today = todayUtc();
    const loans = await ctx.db.query("loans").withIndex("by_tool", (q) => q.eq("toolId", toolId)).take(500);
    const booked = loans
      .filter((l) => l.status === "approved" && busyUntil(l, today) >= today)
      // An overdue loan keeps the tool until it is returned: open-ended.
      .map((l) => ({ startDate: l.startDate, endDate: busyUntil(l, today), untilReturned: busyUntil(l, today) === OPEN_ENDED }))
      .sort((a, b) => a.startDate.localeCompare(b.startDate));
    return {
      _id: t._id,
      name: t.name,
      category: t.category,
      condition: t.condition,
      description: t.description,
      photoUrl: t.photoId ? await ctx.storage.getUrl(t.photoId) : null,
      isMine: t.ownerId === me._id,
      trustedLender: owner?.trustedLender ?? false,
      booked,
      hasPendingRequest: loans.some((l) => l.borrowerId === me._id && l.status === "pending"),
    };
  },
});

/** Admin moderation list. Separate from the public query so the admin view
 *  is not tied to what signed-out visitors may see, and shows whose listing
 *  it is. Newest first. */
export const adminListAll = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const tools = await ctx.db.query("tools").order("desc").take(500);
    return await Promise.all(
      tools.map(async (t) => ({
        _id: t._id,
        name: t.name,
        category: t.category,
        ownerName: (await ctx.db.get(t.ownerId))?.name ?? "deleted user",
      })),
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
    const fields = clean(args);
    return await ctx.db.insert("tools", { ownerId: me._id, ...fields, searchText: searchText(fields) });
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
    const fields = clean(rest);
    await ctx.db.patch(toolId, { ...fields, searchText: searchText(fields) });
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

/** One-off migration for listings created before search existed:
 *  npx convex run tools:backfillSearchText */
export const backfillSearchText = internalMutation({
  args: {},
  handler: async (ctx) => {
    let updated = 0;
    for await (const t of ctx.db.query("tools")) {
      if (t.searchText === undefined) {
        await ctx.db.patch(t._id, { searchText: searchText(t) });
        updated++;
      }
    }
    return updated;
  },
});
