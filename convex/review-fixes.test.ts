// Regression tests for issues found in the independent review.
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { STUCK_AFTER_MS } from "./notifications";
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

async function setup(bobEmail: string | null = "bob@example.test") {
  const fetchMock = vi.fn(async () => new Response("ok", { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
  const t = convexTest(schema, modules);
  const alice = t.withIdentity({ tokenIdentifier: "test|alice", name: "Alice Anderson", email: "alice@example.test" });
  const bob = t.withIdentity({ tokenIdentifier: "test|bob", givenName: "Bob", email: bobEmail ?? undefined });
  await alice.mutation(api.users.store, {});
  await bob.mutation(api.users.store, {});
  const toolId = await alice.mutation(api.tools.create, { name: "Drill", category: "Power tools", condition: "OK", description: "" });
  return { t, alice, bob, toolId, fetchMock };
}

describe("review fixes", () => {
  it("a request cannot be approved once its start date has passed", async () => {
    const { alice, bob, toolId } = await setup();
    const loanId = await bob.mutation(api.loans.request, { toolId, startDate: iso(START + DAY), endDate: iso(START + 2 * DAY) });
    vi.setSystemTime(START + 3 * DAY);
    await expect(alice.mutation(api.loans.approve, { loanId })).rejects.toThrow(/REQUEST_EXPIRED/);
    await alice.mutation(api.loans.reject, { loanId }); // declining still works
  });

  it("deleting a listing cancels approved loans that have not started, keeps ongoing ones", async () => {
    const { t, alice, bob, toolId } = await setup();
    const ongoing = await bob.mutation(api.loans.request, { toolId, startDate: iso(START), endDate: iso(START + DAY) });
    await alice.mutation(api.loans.approve, { loanId: ongoing });
    const future = await bob.mutation(api.loans.request, { toolId, startDate: iso(START + 5 * DAY), endDate: iso(START + 6 * DAY) });
    await alice.mutation(api.loans.approve, { loanId: future });
    await alice.mutation(api.tools.remove, { toolId });
    const status = async (id: typeof ongoing) => (await t.run((ctx) => ctx.db.get(id)))!.status;
    expect(await status(future)).toBe("rejected");
    expect(await status(ongoing)).toBe("approved");
  });

  it("a recipient without email is recorded as notification_failed, never as sent", async () => {
    const { t, bob, fetchMock } = await setup(null);
    // Bob has no email; make him the lender so loan.requested targets him.
    const bobTool = await bob.mutation(api.tools.create, { name: "Saw", category: "Hand tools", condition: "OK", description: "" });
    const alice = t.withIdentity({ tokenIdentifier: "test|alice" });
    const loanId = await alice.mutation(api.loans.request, { toolId: bobTool, startDate: iso(START + DAY), endDate: iso(START + DAY) });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(fetchMock).not.toHaveBeenCalled();
    const events = await t.run((ctx) => ctx.db.query("automationEvents").collect());
    expect(events.filter((e) => e.loanId === loanId).map((e) => e.kind)).toEqual(["notification_failed"]);
  });

  it("an outbox row whose delivery never reported back is re-queued", async () => {
    const { t, bob, toolId, fetchMock } = await setup();
    await bob.mutation(api.loans.request, { toolId, startDate: iso(START + DAY), endDate: iso(START + DAY) });
    // Simulate the scheduled action dying: drop it, leave the row pending.
    await t.run(async (ctx) => {
      for (const job of await ctx.db.system.query("_scheduled_functions").collect()) await ctx.scheduler.cancel(job._id);
    });
    expect(await t.mutation(internal.notifications.requeueStuck, {})).toBe(0); // too fresh
    vi.setSystemTime(START + STUCK_AFTER_MS + 1000);
    expect(await t.mutation(internal.notifications.requeueStuck, {})).toBe(1);
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [row] = await t.run((ctx) => ctx.db.query("outbox").collect());
    expect(row.status).toBe("sent");
  });

  it("the lender's name is hidden from the borrower until approval", async () => {
    const { alice, bob, toolId } = await setup();
    const loanId = await bob.mutation(api.loans.request, { toolId, startDate: iso(START + DAY), endDate: iso(START + DAY) });
    expect((await bob.query(api.loans.myRequests, {}))[0].lenderName).toBeUndefined();
    await alice.mutation(api.loans.approve, { loanId });
    expect((await bob.query(api.loans.myRequests, {}))[0].lenderName).toBe("Alice");
  });

  it("only the first name is stored when the token has no given_name", async () => {
    const { alice } = await setup();
    expect((await alice.query(api.users.me, {}))?.name).toBe("Alice");
  });
});
