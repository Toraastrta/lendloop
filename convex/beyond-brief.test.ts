// Problems found while using the app end to end, beyond the brief's list.
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";
import { modules } from "./test.setup";

const DAY = 86_400_000;
const START = Date.UTC(2026, 0, 10, 9);
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(START);
  process.env.CONVEX_TO_N8N_SECRET = "convex-to-n8n-test-secret";
  process.env.N8N_LOAN_EVENTS_WEBHOOK_URL = "http://n8n.test/webhook/lendloop-loan-events";
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function setup() {
  vi.stubGlobal("fetch", vi.fn(async () => new Response("ok", { status: 200 })));
  const t = convexTest(schema, modules);
  const alice = t.withIdentity({ tokenIdentifier: "test|alice", givenName: "Alice", email: "alice@example.test" });
  const bob = t.withIdentity({ tokenIdentifier: "test|bob", givenName: "Bob", email: "bob@example.test" });
  const carol = t.withIdentity({ tokenIdentifier: "test|carol", givenName: "Carol", email: "carol@example.test" });
  for (const u of [alice, bob, carol]) await u.mutation(api.users.store, {});
  const toolId = await alice.mutation(api.tools.create, { name: "Drill", category: "Power tools", condition: "OK", description: "" });
  return { t, alice, bob, carol, toolId };
}

/** Payload of the outbox row for one loan event (what n8n would receive). */
async function payloadFor(t: Awaited<ReturnType<typeof setup>>["t"], loanId: Id<"loans">, type: string) {
  const row = await t.run((ctx) =>
    ctx.db.query("outbox").withIndex("by_event", (q) => q.eq("eventId", `${loanId}:${type}`)).unique(),
  );
  return row ? JSON.parse(row.payload) : null;
}

describe("borrower can withdraw a pending request", () => {
  it("cancels, notifies the lender, and lets the borrower request again with new dates", async () => {
    const { t, bob, toolId } = await setup();
    const first = await bob.mutation(api.loans.request, { toolId, startDate: iso(START + DAY), endDate: iso(START + 2 * DAY) });
    // Before the fix the borrower was stuck here until the lender acted.
    await expect(
      bob.mutation(api.loans.request, { toolId, startDate: iso(START + 3 * DAY), endDate: iso(START + 4 * DAY) }),
    ).rejects.toThrow(/ALREADY_REQUESTED/);

    await bob.mutation(api.loans.cancel, { loanId: first });
    expect((await t.run((ctx) => ctx.db.get(first)))!.status).toBe("cancelled");
    const p = await payloadFor(t, first, "loan.cancelled");
    expect(p.recipient).toMatchObject({ role: "lender", firstName: "Alice" });
    expect(JSON.stringify(p)).not.toContain("bob@example.test");

    await bob.mutation(api.loans.request, { toolId, startDate: iso(START + 3 * DAY), endDate: iso(START + 4 * DAY) });
  });

  it("only the borrower can cancel, and only while pending", async () => {
    const { alice, bob, carol, toolId } = await setup();
    const loanId = await bob.mutation(api.loans.request, { toolId, startDate: iso(START + DAY), endDate: iso(START + 2 * DAY) });
    await expect(alice.mutation(api.loans.cancel, { loanId })).rejects.toThrow(/FORBIDDEN/);
    await expect(carol.mutation(api.loans.cancel, { loanId })).rejects.toThrow(/FORBIDDEN/);
    await alice.mutation(api.loans.approve, { loanId });
    await expect(bob.mutation(api.loans.cancel, { loanId })).rejects.toThrow(/INVALID_TRANSITION/);
  });
});

describe("approving closes requests that can no longer be approved", () => {
  it("declines overlapping pending requests with a reason, leaves others pending", async () => {
    const { t, alice, bob, carol, toolId } = await setup();
    const winner = await bob.mutation(api.loans.request, { toolId, startDate: iso(START + DAY), endDate: iso(START + 3 * DAY) });
    const overlapping = await carol.mutation(api.loans.request, { toolId, startDate: iso(START + 2 * DAY), endDate: iso(START + 4 * DAY) });
    const dave = t.withIdentity({ tokenIdentifier: "test|dave", givenName: "Dave", email: "dave@example.test" });
    await dave.mutation(api.users.store, {});
    const later = await dave.mutation(api.loans.request, { toolId, startDate: iso(START + 10 * DAY), endDate: iso(START + 11 * DAY) });

    await alice.mutation(api.loans.approve, { loanId: winner });

    const status = async (id: Id<"loans">) => (await t.run((ctx) => ctx.db.get(id)))!.status;
    expect(await status(overlapping)).toBe("rejected");
    expect(await status(later)).toBe("pending");
    const p = await payloadFor(t, overlapping, "loan.rejected");
    expect(p.loan.reason).toBe("dates_taken");
    expect(p.recipient.firstName).toBe("Carol");
  });
});

describe("system declines say why", () => {
  it("a lender's own decline has no reason; a deleted listing says listing_removed", async () => {
    const { t, alice, bob, toolId } = await setup();
    const declined = await bob.mutation(api.loans.request, { toolId, startDate: iso(START + DAY), endDate: iso(START + 2 * DAY) });
    await alice.mutation(api.loans.reject, { loanId: declined });
    expect((await payloadFor(t, declined, "loan.rejected")).loan.reason).toBeUndefined();

    const pending = await bob.mutation(api.loans.request, { toolId, startDate: iso(START + 5 * DAY), endDate: iso(START + 6 * DAY) });
    await alice.mutation(api.tools.remove, { toolId });
    expect((await payloadFor(t, pending, "loan.rejected")).loan.reason).toBe("listing_removed");
  });
});

describe("users.me tells the UI whether emails can reach you", () => {
  it("exposes hasEmail, not the address", async () => {
    const t = convexTest(schema, modules);
    const noMail = t.withIdentity({ tokenIdentifier: "test|nomail", givenName: "Nia" });
    await noMail.mutation(api.users.store, {});
    const me = await noMail.query(api.users.me, {});
    expect(me).toMatchObject({ name: "Nia", hasEmail: false });
    expect(JSON.stringify(me)).not.toContain("@");
  });
});

describe("loan detail dialog data", () => {
  it("is visible to borrower, lender and admin only, with the same name hiding as the lists", async () => {
    const { t, alice, bob, carol, toolId } = await setup();
    const loanId = await bob.mutation(api.loans.request, { toolId, startDate: iso(START + DAY), endDate: iso(START + 2 * DAY) });

    await expect(carol.query(api.loans.detail, { loanId })).rejects.toThrow(/FORBIDDEN/);
    await expect(t.query(api.loans.detail, { loanId })).rejects.toThrow(/UNAUTHENTICATED/);

    const asBorrower = await bob.query(api.loans.detail, { loanId });
    expect(asBorrower.viewer).toBe("borrower");
    expect(asBorrower.lenderName).toBeUndefined(); // hidden while pending
    expect(asBorrower.tool).toMatchObject({ category: "Power tools", condition: "OK" });

    const asLender = await alice.query(api.loans.detail, { loanId });
    expect(asLender).toMatchObject({ viewer: "lender", borrowerName: "Bob" });
    expect(asLender.history.map((e) => e.kind)).toEqual([]); // delivery is scheduled, not yet run

    await alice.mutation(api.loans.approve, { loanId });
    expect((await bob.query(api.loans.detail, { loanId })).lenderName).toBe("Alice");

    // Admin sees it; no email addresses or automation error text in the payload.
    await t.run(async (ctx) => {
      const c = await ctx.db.query("users").withIndex("by_token", (q) => q.eq("tokenIdentifier", "test|carol")).unique();
      await ctx.db.patch(c!._id, { role: "admin" });
    });
    const asAdmin = await carol.query(api.loans.detail, { loanId });
    expect(asAdmin.viewer).toBe("admin");
    expect(JSON.stringify(asAdmin)).not.toContain("@");
    expect(JSON.stringify(asAdmin)).not.toContain("detail");
  });

  it("says when the listing has been removed", async () => {
    const { alice, bob, toolId } = await setup();
    const loanId = await bob.mutation(api.loans.request, { toolId, startDate: iso(START + DAY), endDate: iso(START + 2 * DAY) });
    await alice.mutation(api.tools.remove, { toolId });
    expect((await bob.query(api.loans.detail, { loanId })).tool).toBeNull();
  });
});

describe("detail history says which notification each line is", () => {
  it("labels events from the key, flags missing email", async () => {
    const { t, alice, bob, toolId } = await setup();
    const loanId = await bob.mutation(api.loans.request, { toolId, startDate: iso(START + DAY), endDate: iso(START + 2 * DAY) });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    await alice.mutation(api.loans.approve, { loanId });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const h = (await alice.query(api.loans.detail, { loanId })).history;
    expect(h.map((e) => [e.kind, e.event, e.noEmail])).toEqual([
      ["notification_sent", "loan.approved", false],
      ["notification_sent", "loan.requested", false],
    ]);
  });
});

describe("editing a listing", () => {
  it("the owner can edit; existing loans keep the name they were requested under; input is validated", async () => {
    const { t, alice, bob, toolId } = await setup();
    const loanId = await bob.mutation(api.loans.request, { toolId, startDate: iso(START + DAY), endDate: iso(START + 2 * DAY) });

    await alice.mutation(api.tools.update, { toolId, name: "  Cordless drill  ", category: "Power tools", condition: "Like new", description: "18V, two batteries" });
    const tool = await t.run((ctx) => ctx.db.get(toolId));
    expect(tool).toMatchObject({ name: "Cordless drill", condition: "Like new", description: "18V, two batteries" });
    expect((await t.run((ctx) => ctx.db.get(loanId)))!.toolName).toBe("Drill");

    await expect(alice.mutation(api.tools.update, { toolId, name: "", category: "Power tools", condition: "OK", description: "" })).rejects.toThrow(/INVALID_NAME/);
    await expect(alice.mutation(api.tools.update, { toolId, name: "Drill", category: "Weapons", condition: "OK", description: "" })).rejects.toThrow(/INVALID_CATEGORY/);
  });
});

describe("availability", () => {
  it("an overdue loan that was never returned keeps the tool busy until it is marked returned", async () => {
    const { alice, bob, carol, toolId } = await setup();
    const status = async () => (await carol.query(api.tools.listForMembers, {})).find((x) => x._id === toolId)!.availability;
    expect(await status()).toBe("available");

    const loanId = await bob.mutation(api.loans.request, { toolId, startDate: iso(START), endDate: iso(START + 2 * DAY) });
    expect(await status()).toBe("available"); // pending is not on loan
    await alice.mutation(api.loans.approve, { loanId });
    expect(await status()).toBe("on_loan");

    // Five days later the end date has passed but Bob still has the drill.
    vi.setSystemTime(START + 5 * DAY);
    expect(await status()).toBe("on_loan");
    const detail = await carol.query(api.tools.detail, { toolId });
    expect(detail!.booked).toEqual([{ startDate: iso(START), endDate: "9999-12-31", untilReturned: true }]);
    await expect(
      carol.mutation(api.loans.request, { toolId, startDate: iso(START + 5 * DAY), endDate: iso(START + 6 * DAY) }),
    ).rejects.toThrow(/DATES_UNAVAILABLE/);

    await alice.mutation(api.loans.markReturned, { loanId });
    expect(await status()).toBe("available");
    expect((await carol.query(api.tools.detail, { toolId }))!.booked).toEqual([]);
    await carol.mutation(api.loans.request, { toolId, startDate: iso(START + 5 * DAY), endDate: iso(START + 6 * DAY) });
  });

  it("a request made before the loan went overdue cannot be approved while the tool is still out", async () => {
    const { alice, bob, carol, toolId } = await setup();
    const bobLoan = await bob.mutation(api.loans.request, { toolId, startDate: iso(START), endDate: iso(START + DAY) });
    await alice.mutation(api.loans.approve, { loanId: bobLoan });
    const carolLoan = await carol.mutation(api.loans.request, { toolId, startDate: iso(START + 3 * DAY), endDate: iso(START + 4 * DAY) });

    vi.setSystemTime(START + 3 * DAY);
    await expect(alice.mutation(api.loans.approve, { loanId: carolLoan })).rejects.toThrow(/DATES_UNAVAILABLE/);
    await alice.mutation(api.loans.markReturned, { loanId: bobLoan });
    await alice.mutation(api.loans.approve, { loanId: carolLoan });
  });
});
