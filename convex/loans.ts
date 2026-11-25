import { ConvexError, v, type Infer } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { currentUser, forbidden, requireAdmin, requireUser } from "./lib/auth";
import { checkLoanDates, overlaps, todayUtc } from "./lib/validate";
import { enqueueLoanEvent } from "./notifications";
import { loanStatus } from "./schema";

type LoanStatus = Infer<typeof loanStatus>;

/** Allowed transitions. Anything else is rejected server-side. */
const TRANSITIONS: Record<LoanStatus, LoanStatus[]> = {
  pending: ["approved", "rejected", "cancelled"],
  approved: ["returned"],
  rejected: [],
  returned: [],
  cancelled: [],
};

/** Why a request was declined by the system rather than by the lender. */
export type DeclineReason = "listing_removed" | "dates_taken";

export async function setLoanStatus(
  ctx: MutationCtx,
  loan: Doc<"loans">,
  next: LoanStatus,
  opts: { listingDeleted?: boolean; reason?: DeclineReason } = {},
) {
  // Extra transition only used when a listing is deleted: an approved loan
  // that has not started yet is cancelled (borrower is notified).
  const cancelFuture = opts.listingDeleted && loan.status === "approved" && next === "rejected";
  if (!cancelFuture && !TRANSITIONS[loan.status].includes(next)) throw new ConvexError("INVALID_TRANSITION");
  await ctx.db.patch(loan._id, { status: next, updatedAt: Date.now() });
  const reason = opts.listingDeleted ? "listing_removed" : opts.reason;
  await enqueueLoanEvent(ctx, { ...loan, status: next }, `loan.${next}`, reason);
}

export const request = mutation({
  args: { toolId: v.id("tools"), startDate: v.string(), endDate: v.string() },
  handler: async (ctx, { toolId, startDate, endDate }) => {
    const me = await requireUser(ctx);
    const tool = await ctx.db.get(toolId);
    if (!tool) throw new ConvexError("NOT_FOUND");
    if (tool.ownerId === me._id) throw new ConvexError("CANNOT_BORROW_OWN_TOOL");
    checkLoanDates(startDate, endDate);

    // One open request per borrower per tool (prevents double-click dupes).
    const existing = await ctx.db.query("loans").withIndex("by_tool", (q) => q.eq("toolId", toolId)).take(500);
    if (existing.some((l) => l.borrowerId === me._id && l.status === "pending")) {
      throw new ConvexError("ALREADY_REQUESTED");
    }
    if (existing.some((l) => l.status === "approved" && overlaps(l.startDate, l.endDate, startDate, endDate))) {
      throw new ConvexError("DATES_UNAVAILABLE");
    }

    const loanId = await ctx.db.insert("loans", {
      toolId,
      toolName: tool.name,
      borrowerId: me._id,
      lenderId: tool.ownerId,
      startDate,
      endDate,
      status: "pending",
      updatedAt: Date.now(),
    });
    const loan = (await ctx.db.get(loanId))!;
    await enqueueLoanEvent(ctx, loan, "loan.requested");
    return loanId;
  },
});

async function loadLoan(ctx: MutationCtx, loanId: Id<"loans">) {
  const loan = await ctx.db.get(loanId);
  if (!loan) throw new ConvexError("NOT_FOUND");
  return loan;
}

/** Only the lender (tool owner) decides. Admins do not act on others' loans. */
export const approve = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const me = await requireUser(ctx);
    const loan = await loadLoan(ctx, loanId);
    if (loan.lenderId !== me._id) forbidden();
    // A request whose start date has passed can only be declined; approving
    // it would create a loan that is instantly "overdue".
    if (loan.status === "pending" && loan.startDate < todayUtc()) throw new ConvexError("REQUEST_EXPIRED");
    const others = await ctx.db.query("loans").withIndex("by_tool", (q) => q.eq("toolId", loan.toolId)).take(500);
    if (others.some((l) => l._id !== loan._id && l.status === "approved" && overlaps(l.startDate, l.endDate, loan.startDate, loan.endDate))) {
      throw new ConvexError("DATES_UNAVAILABLE");
    }
    await setLoanStatus(ctx, loan, "approved");
    // Other pending requests for overlapping dates can never be approved now.
    // Decline them so those borrowers hear back instead of waiting forever.
    for (const l of others) {
      if (l._id !== loan._id && l.status === "pending" && overlaps(l.startDate, l.endDate, loan.startDate, loan.endDate)) {
        await setLoanStatus(ctx, l, "rejected", { reason: "dates_taken" });
      }
    }
  },
});

/** The borrower withdraws a pending request (e.g. to change the dates). */
export const cancel = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const me = await requireUser(ctx);
    const loan = await loadLoan(ctx, loanId);
    if (loan.borrowerId !== me._id) forbidden();
    await setLoanStatus(ctx, loan, "cancelled");
  },
});

export const reject = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const me = await requireUser(ctx);
    const loan = await loadLoan(ctx, loanId);
    if (loan.lenderId !== me._id) forbidden();
    await setLoanStatus(ctx, loan, "rejected");
  },
});

export const markReturned = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const me = await requireUser(ctx);
    const loan = await loadLoan(ctx, loanId);
    if (loan.lenderId !== me._id) forbidden();
    await setLoanStatus(ctx, loan, "returned");
  },
});

/** Shape returned to the UI. The counterpart is shown by first name only. */
async function present(ctx: QueryCtx, loan: Doc<"loans">, viewer: "borrower" | "lender" | "admin") {
  const events = await ctx.db
    .query("automationEvents")
    .withIndex("by_loan", (q) => q.eq("loanId", loan._id))
    .order("desc")
    .take(5);
  const borrower = viewer !== "borrower" ? await ctx.db.get(loan.borrowerId) : null;
  // The owner of a listing is revealed to a borrower only once the loan is
  // approved, so requesting a tool can't be used to de-anonymise listings.
  const revealLender = viewer === "admin" || (viewer === "borrower" && (loan.status === "approved" || loan.status === "returned"));
  const lender = revealLender ? await ctx.db.get(loan.lenderId) : null;
  return {
    _id: loan._id,
    toolName: loan.toolName,
    startDate: loan.startDate,
    endDate: loan.endDate,
    status: loan.status,
    borrowerName: borrower?.name,
    lenderName: lender?.name,
    lenderTrusted: lender?.trustedLender,
    automation: events.map((e) => ({ kind: e.kind, at: e.at })),
  };
}

export const myRequests = query({
  args: {},
  handler: async (ctx) => {
    const me = await currentUser(ctx);
    if (!me) return [];
    const loans = await ctx.db.query("loans").withIndex("by_borrower", (q) => q.eq("borrowerId", me._id)).order("desc").take(200);
    return await Promise.all(loans.map((l) => present(ctx, l, "borrower")));
  },
});

export const incoming = query({
  args: {},
  handler: async (ctx) => {
    const me = await currentUser(ctx);
    if (!me) return [];
    const loans = await ctx.db.query("loans").withIndex("by_lender", (q) => q.eq("lenderId", me._id)).order("desc").take(200);
    return await Promise.all(loans.map((l) => present(ctx, l, "lender")));
  },
});

/** Everything the detail dialog shows, for one loan. Same visibility rules as
 *  the lists: borrower, lender or admin only, and the lender's name is
 *  hidden from the borrower until approval. Automation `detail` text is not
 *  returned (error messages can quote email addresses). */
export const detail = query({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const me = await requireUser(ctx);
    const loan = await ctx.db.get(loanId);
    if (!loan) throw new ConvexError("NOT_FOUND");
    const viewer =
      loan.borrowerId === me._id ? "borrower" : loan.lenderId === me._id ? "lender" : me.role === "admin" ? "admin" : null;
    if (!viewer) forbidden();
    const base = await present(ctx, loan, viewer);
    const history = await ctx.db
      .query("automationEvents")
      .withIndex("by_loan", (q) => q.eq("loanId", loan._id))
      .order("desc")
      .take(20);
    const tool = await ctx.db.get(loan.toolId);
    return {
      ...base,
      viewer,
      requestedAt: loan._creationTime,
      updatedAt: loan.updatedAt,
      tool: tool
        ? {
            category: tool.category,
            condition: tool.condition,
            description: tool.description,
            photoUrl: tool.photoId ? await ctx.storage.getUrl(tool.photoId) : null,
          }
        : null,
      history: history.map((e) => ({
        kind: e.kind,
        at: e.at,
        // Which notification it was, read from our own key format
        // (notify[-noemail|-failed]:<loanId>:<type>), never from free text.
        event: /^notify(?:-noemail|-failed)?:[^:]+:(loan\.[a-z]+)/.exec(e.idempotencyKey)?.[1] ?? null,
        noEmail: e.idempotencyKey.startsWith("notify-noemail:"),
      })),
    };
  },
});

export const adminListAll = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const loans = await ctx.db.query("loans").order("desc").take(500);
    return await Promise.all(loans.map((l) => present(ctx, l, "admin")));
  },
});
