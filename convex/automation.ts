import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";
import { addEvent } from "./notifications";
import { isIsoDate, todayUtc } from "./lib/validate";

export const reminderKey = (loanId: string, runDate: string) => `reminder:${loanId}:${runDate}`;

/** Approved loans whose end date is before today and that have not been
 *  reminded yet today. Only what the reminder email needs is returned. */
export const overdueLoans = internalQuery({
  args: {},
  handler: async (ctx) => {
    const asOf = todayUtc();
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_status_end", (q) => q.eq("status", "approved").lt("endDate", asOf))
      .take(500);
    const out = [];
    let skippedNoEmail = 0;
    for (const loan of loans) {
      const already = await ctx.db
        .query("automationEvents")
        .withIndex("by_key", (q) => q.eq("idempotencyKey", reminderKey(loan._id, asOf)))
        .first();
      if (already) continue;
      const borrower = await ctx.db.get(loan.borrowerId);
      if (!borrower?.email) {
        skippedNoEmail++;
        continue;
      }
      out.push({
        loanId: loan._id,
        toolName: loan.toolName,
        endDate: loan.endDate,
        daysOverdue: Math.round((Date.parse(asOf) - Date.parse(loan.endDate)) / 86_400_000),
        borrower: { firstName: borrower.name, email: borrower.email },
      });
    }
    return { asOf, loans: out, skippedNoEmail };
  },
});

/** Idempotent write-back from n8n. Each (loan, runDate) is recorded at most
 *  once as sent; replays and retries return the same counts without new rows. */
export const recordReminderResults = internalMutation({
  args: {
    runDate: v.string(),
    results: v.array(
      v.object({
        loanId: v.string(),
        status: v.union(v.literal("sent"), v.literal("failed")),
        error: v.optional(v.string()),
      }),
    ),
  },
  handler: async (ctx, { runDate, results }) => {
    if (!isIsoDate(runDate) || runDate > todayUtc()) throw new Error("INVALID_RUN_DATE");
    let recorded = 0;
    let duplicates = 0;
    let unknown = 0;
    for (const r of results) {
      const loanId = ctx.db.normalizeId("loans", r.loanId);
      const loan = loanId ? await ctx.db.get(loanId) : null;
      if (!loan) {
        unknown++;
        continue;
      }
      const inserted =
        r.status === "sent"
          ? await addEvent(ctx, loan._id, "reminder_sent", reminderKey(loan._id, runDate))
          : await addEvent(ctx, loan._id, "reminder_failed", `reminder-failed:${loan._id}:${runDate}`, r.error?.slice(0, 200));
      if (inserted) recorded++;
      else duplicates++;
    }
    return { recorded, duplicates, unknown };
  },
});
