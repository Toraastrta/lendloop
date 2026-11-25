import { v } from "convex/values";
import { internalMutation } from "./_generated/server";

/**
 * Local demo helper: moves an approved loan's dates into the past so the
 * daily overdue workflow has something to remind about. Internal (not
 * callable from clients) and refuses to run unless the deployment has
 * LENDLOOP_ALLOW_DEV_SEED=true.
 *   npx convex run dev:makeOverdue '{"loanId":"...","daysOverdue":2}'
 */
export const makeOverdue = internalMutation({
  args: { loanId: v.id("loans"), daysOverdue: v.number() },
  handler: async (ctx, { loanId, daysOverdue }) => {
    if (process.env.LENDLOOP_ALLOW_DEV_SEED !== "true") throw new Error("dev seed disabled");
    const loan = await ctx.db.get(loanId);
    if (!loan || loan.status !== "approved") throw new Error("loan must exist and be approved");
    const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
    await ctx.db.patch(loanId, { startDate: day(-daysOverdue - 3), endDate: day(-daysOverdue) });
  },
});
