import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export const loanStatus = v.union(
  v.literal("pending"),
  v.literal("approved"),
  v.literal("rejected"),
  v.literal("returned"),
  v.literal("cancelled"),
);

export default defineSchema({
  // One row per Clerk user. Role and Trusted Lender live here (not in the
  // client) so every Convex function can check them server-side.
  users: defineTable({
    tokenIdentifier: v.string(),
    name: v.string(),
    // Only used to address notifications; never returned to other users.
    email: v.optional(v.string()),
    role: v.union(v.literal("admin"), v.literal("user")),
    trustedLender: v.boolean(),
  }).index("by_token", ["tokenIdentifier"]),

  tools: defineTable({
    ownerId: v.id("users"),
    name: v.string(),
    category: v.string(),
    condition: v.string(),
    description: v.string(),
    // Re-encoded JPEG, checked server-side for metadata (convex/lib/photo.ts).
    photoId: v.optional(v.id("_storage")),
    // name + description, for the members' search. Kept in sync by create/update.
    searchText: v.optional(v.string()),
  })
    .index("by_owner", ["ownerId"])
    .index("by_category", ["category"])
    .index("by_photo", ["photoId"])
    // Public search: name only, since descriptions are members-only and a
    // description match would leak their content to signed-out visitors.
    .searchIndex("search_name", { searchField: "name", filterFields: ["category"] })
    .searchIndex("search_text", { searchField: "searchText", filterFields: ["category"] }),

  loans: defineTable({
    toolId: v.id("tools"),
    // Snapshot so loan history survives a listing being deleted.
    toolName: v.string(),
    borrowerId: v.id("users"),
    lenderId: v.id("users"),
    // Calendar dates, "YYYY-MM-DD", inclusive.
    startDate: v.string(),
    endDate: v.string(),
    status: loanStatus,
    updatedAt: v.number(),
  })
    .index("by_tool", ["toolId"])
    .index("by_borrower", ["borrowerId"])
    .index("by_lender", ["lenderId"])
    .index("by_status_end", ["status", "endDate"]),

  // History of automation per loan ("Reminder sent 2 days ago").
  // idempotencyKey is unique by convention (checked before insert), so a
  // retried write-back never creates a second row.
  automationEvents: defineTable({
    loanId: v.id("loans"),
    kind: v.union(
      v.literal("notification_sent"),
      v.literal("notification_failed"),
      v.literal("reminder_sent"),
      v.literal("reminder_failed"),
    ),
    idempotencyKey: v.string(),
    at: v.number(),
    detail: v.optional(v.string()),
  })
    .index("by_key", ["idempotencyKey"])
    .index("by_loan", ["loanId", "at"]),

  // Outbox for Convex -> n8n webhooks. A row is written in the same
  // transaction as the loan change, then delivered (with retries) by an
  // action, so a failed delivery is recorded instead of disappearing.
  outbox: defineTable({
    eventId: v.string(),
    loanId: v.id("loans"),
    type: v.string(),
    payload: v.string(),
    status: v.union(v.literal("pending"), v.literal("sent"), v.literal("failed")),
    attempts: v.number(),
    lastError: v.optional(v.string()),
    updatedAt: v.number(),
  })
    .index("by_event", ["eventId"])
    .index("by_status", ["status"]),
});
