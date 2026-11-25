import { ConvexError, v } from "convex/values";
import { internalMutation, mutation, query } from "./_generated/server";
import { currentUser, requireAdmin } from "./lib/auth";

/** Called by the client after sign-in. Name/email come from the verified
 *  JWT, never from client arguments. New users are always role "user". */
export const store = mutation({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new ConvexError("UNAUTHENTICATED");
    // First name only: it is shown to counterparties and used in emails.
    const name = (identity.givenName ?? identity.name?.trim().split(/\s+/)[0] ?? "Neighbor").slice(0, 60) || "Neighbor";
    const email = identity.email;
    const existing = await ctx.db
      .query("users")
      .withIndex("by_token", (q) => q.eq("tokenIdentifier", identity.tokenIdentifier))
      .unique();
    if (existing) {
      if (existing.name !== name || existing.email !== email) {
        await ctx.db.patch(existing._id, { name, email });
      }
      return existing._id;
    }
    return await ctx.db.insert("users", {
      tokenIdentifier: identity.tokenIdentifier,
      name,
      email,
      role: "user",
      trustedLender: false,
    });
  },
});

export const me = query({
  args: {},
  handler: async (ctx) => {
    const user = await currentUser(ctx);
    if (!user) return null;
    // hasEmail, not the address: the UI only needs to warn when emails can't reach you.
    return { _id: user._id, name: user.name, role: user.role, trustedLender: user.trustedLender, hasEmail: Boolean(user.email) };
  },
});

export const adminList = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const users = await ctx.db.query("users").take(500);
    return users.map((u) => ({
      _id: u._id,
      name: u.name,
      role: u.role,
      trustedLender: u.trustedLender,
    }));
  },
});

export const setTrustedLender = mutation({
  args: { userId: v.id("users"), trusted: v.boolean() },
  handler: async (ctx, { userId, trusted }) => {
    await requireAdmin(ctx);
    const target = await ctx.db.get(userId);
    if (!target) throw new ConvexError("NOT_FOUND");
    await ctx.db.patch(userId, { trustedLender: trusted });
  },
});

/** Not callable from clients (internal). Promote the first admin with:
 *  npx convex run users:setRole '{"tokenIdentifier":"...","role":"admin"}' */
export const setRole = internalMutation({
  args: { tokenIdentifier: v.string(), role: v.union(v.literal("admin"), v.literal("user")) },
  handler: async (ctx, { tokenIdentifier, role }) => {
    const user = await ctx.db
      .query("users")
      .withIndex("by_token", (q) => q.eq("tokenIdentifier", tokenIdentifier))
      .unique();
    if (!user) throw new Error("NOT_FOUND: user must sign in once first");
    await ctx.db.patch(user._id, { role });
  },
});
