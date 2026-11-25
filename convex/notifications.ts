import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  internalAction,
  internalMutation,
  internalQuery,
  mutation,
  query,
  type MutationCtx,
} from "./_generated/server";
import { requireAdmin } from "./lib/auth";
import { SIGNATURE_HEADER, sign, TIMESTAMP_HEADER } from "./lib/hmac";

export const MAX_ATTEMPTS = 5;
const BASE_BACKOFF_MS = 30_000;

/**
 * Payload sent to n8n. Deliberately minimal: only the person who must act
 * on the event (lender for a new request, borrower for a decision) and only
 * what the email needs. No user ids, no other party's contact details,
 * no tool description.
 */
export type LoanEventPayload = {
  eventId: string;
  type: string;
  occurredAt: string;
  loan: { id: string; toolName: string; startDate: string; endDate: string; status: string; reason?: string };
  recipient: { role: "lender" | "borrower"; firstName: string; email: string };
};

export async function enqueueLoanEvent(ctx: MutationCtx, loan: Doc<"loans">, type: string, reason?: string) {
  // Status only moves forward, so loanId + type is unique per real event.
  // n8n can use it to drop duplicate deliveries.
  const eventId = `${loan._id}:${type}`;
  const existing = await ctx.db.query("outbox").withIndex("by_event", (q) => q.eq("eventId", eventId)).unique();
  if (existing) return;

  // The lender hears about new and withdrawn requests; the borrower about decisions.
  const recipientRole = type === "loan.requested" || type === "loan.cancelled" ? "lender" : "borrower";
  const recipient = await ctx.db.get(recipientRole === "lender" ? loan.lenderId : loan.borrowerId);
  if (!recipient?.email) {
    // Nothing to deliver to. Record it instead of letting n8n "succeed"
    // with a skipped send that would look like "Notification sent".
    await addEvent(ctx, loan._id, "notification_failed", `notify-noemail:${eventId}`, "recipient has no email on file");
    return;
  }
  const payload: LoanEventPayload = {
    eventId,
    type,
    occurredAt: new Date().toISOString(),
    loan: {
      id: loan._id,
      toolName: loan.toolName,
      startDate: loan.startDate,
      endDate: loan.endDate,
      status: loan.status,
      ...(reason ? { reason } : {}),
    },
    recipient: { role: recipientRole, firstName: recipient.name, email: recipient.email },
  };
  const outboxId = await ctx.db.insert("outbox", {
    eventId,
    loanId: loan._id,
    type,
    payload: JSON.stringify(payload),
    status: "pending",
    attempts: 0,
    updatedAt: Date.now(),
  });
  // Runs only if this mutation commits.
  await ctx.scheduler.runAfter(0, internal.notifications.deliver, { outboxId });
}

export const getOutbox = internalQuery({
  args: { outboxId: v.id("outbox") },
  handler: (ctx, { outboxId }) => ctx.db.get(outboxId),
});

export const recordAttempt = internalMutation({
  args: { outboxId: v.id("outbox"), ok: v.boolean(), error: v.optional(v.string()) },
  handler: async (ctx, { outboxId, ok, error }) => {
    const row = await ctx.db.get(outboxId);
    if (!row || row.status !== "pending") return;
    const attempts = row.attempts + 1;
    const now = Date.now();
    if (ok) {
      await ctx.db.patch(outboxId, { status: "sent", attempts, lastError: undefined, updatedAt: now });
      await addEvent(ctx, row.loanId, "notification_sent", `notify:${row.eventId}`, row.type);
      return;
    }
    if (attempts >= MAX_ATTEMPTS) {
      // Dead letter: stays visible to admins, who can retry it.
      await ctx.db.patch(outboxId, { status: "failed", attempts, lastError: error, updatedAt: now });
      await addEvent(ctx, row.loanId, "notification_failed", `notify-failed:${row.eventId}:${now}`, error);
      console.error(`[outbox] giving up on ${row.eventId}: ${error}`);
      return;
    }
    await ctx.db.patch(outboxId, { attempts, lastError: error, updatedAt: now });
    const delay = BASE_BACKOFF_MS * 2 ** (attempts - 1);
    await ctx.scheduler.runAfter(delay, internal.notifications.deliver, { outboxId });
  },
});

/** Convex runs scheduled actions at most once. If `deliver` dies before
 *  recording its attempt (timeout, restart), the row would stay pending
 *  forever. This cron-driven sweep re-schedules such rows. The threshold is
 *  far above the longest backoff (4 min) plus the fetch timeout. */
export const STUCK_AFTER_MS = 15 * 60_000;
export const requeueStuck = internalMutation({
  args: {},
  handler: async (ctx) => {
    const cutoff = Date.now() - STUCK_AFTER_MS;
    const pending = await ctx.db.query("outbox").withIndex("by_status", (q) => q.eq("status", "pending")).take(200);
    let requeued = 0;
    for (const row of pending) {
      if (row.updatedAt >= cutoff) continue;
      await ctx.db.patch(row._id, { updatedAt: Date.now(), lastError: row.lastError ?? "requeued: delivery did not report back" });
      await ctx.scheduler.runAfter(0, internal.notifications.deliver, { outboxId: row._id });
      requeued++;
    }
    if (requeued) console.warn(`[outbox] requeued ${requeued} stuck deliveries`);
    return requeued;
  },
});

export const deliver = internalAction({
  args: { outboxId: v.id("outbox") },
  handler: async (ctx, { outboxId }) => {
    const row = await ctx.runQuery(internal.notifications.getOutbox, { outboxId });
    if (!row || row.status !== "pending") return;

    const url = process.env.N8N_LOAN_EVENTS_WEBHOOK_URL;
    const secret = process.env.CONVEX_TO_N8N_SECRET;
    if (!url || !secret) {
      await ctx.runMutation(internal.notifications.recordAttempt, {
        outboxId,
        ok: false,
        error: "N8N_LOAN_EVENTS_WEBHOOK_URL or CONVEX_TO_N8N_SECRET not set",
      });
      return;
    }

    const { timestamp, signature } = await sign(secret, "loan-event", row.payload);
    let ok = false;
    let error: string | undefined;
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          [TIMESTAMP_HEADER]: timestamp,
          [SIGNATURE_HEADER]: signature,
          "x-lendloop-event-id": row.eventId,
        },
        body: row.payload,
        // n8n answers only after the email is handed to SMTP (1 retry,
        // 2 s apart), so allow well over that before treating it as failed.
        signal: AbortSignal.timeout(60_000),
      });
      ok = res.ok;
      if (!ok) error = `HTTP ${res.status}`;
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
    await ctx.runMutation(internal.notifications.recordAttempt, { outboxId, ok, error });
  },
});

export async function addEvent(
  ctx: MutationCtx,
  loanId: Id<"loans">,
  kind: Doc<"automationEvents">["kind"],
  idempotencyKey: string,
  detail?: string,
) {
  const dup = await ctx.db
    .query("automationEvents")
    .withIndex("by_key", (q) => q.eq("idempotencyKey", idempotencyKey))
    .first();
  if (dup) return false;
  await ctx.db.insert("automationEvents", { loanId, kind, idempotencyKey, at: Date.now(), detail });
  return true;
}

export const adminFailedDeliveries = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const rows = await ctx.db.query("outbox").withIndex("by_status", (q) => q.eq("status", "failed")).take(100);
    return rows.map((r) => ({ _id: r._id, eventId: r.eventId, type: r.type, attempts: r.attempts, lastError: r.lastError, updatedAt: r.updatedAt }));
  },
});

export const adminRetryDelivery = mutation({
  args: { outboxId: v.id("outbox") },
  handler: async (ctx, { outboxId }) => {
    await requireAdmin(ctx);
    const row = await ctx.db.get(outboxId);
    if (!row) throw new ConvexError("NOT_FOUND");
    if (row.status !== "failed") throw new ConvexError("NOT_FAILED");
    await ctx.db.patch(outboxId, { status: "pending", attempts: 0, updatedAt: Date.now() });
    await ctx.scheduler.runAfter(0, internal.notifications.deliver, { outboxId });
  },
});
