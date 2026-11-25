import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { sign } from "./lib/hmac";
import { MAX_ATTEMPTS } from "./notifications";
import schema from "./schema";
import { modules } from "./test.setup";

const DAY = 86_400_000;
const START = Date.UTC(2026, 0, 10, 9);
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const N8N_SECRET = "n8n-to-convex-test-secret";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(START);
  process.env.N8N_TO_CONVEX_SECRET = N8N_SECRET;
  process.env.CONVEX_TO_N8N_SECRET = "convex-to-n8n-test-secret";
  process.env.N8N_LOAN_EVENTS_WEBHOOK_URL = "http://n8n.test/webhook/lendloop-loan-events";
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** An approved loan that ended yesterday-ish, i.e. overdue "now". */
async function overdueSetup() {
  vi.stubGlobal("fetch", vi.fn(async () => new Response("ok", { status: 200 })));
  const t = convexTest(schema, modules);
  const alice = t.withIdentity({ tokenIdentifier: "test|alice", givenName: "Alice", email: "alice@example.test" });
  const bob = t.withIdentity({ tokenIdentifier: "test|bob", givenName: "Bob", email: "bob@example.test" });
  await alice.mutation(api.users.store, {});
  await bob.mutation(api.users.store, {});
  const toolId = await alice.mutation(api.tools.create, { name: "Ladder", category: "Ladders", condition: "Good", description: "" });
  const loanId = await bob.mutation(api.loans.request, { toolId, startDate: iso(START), endDate: iso(START + 2 * DAY) });
  await alice.mutation(api.loans.approve, { loanId });
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  vi.setSystemTime(START + 5 * DAY); // 3 days overdue
  return { t, alice, bob, toolId, loanId };
}

async function signedFetch(t: ReturnType<typeof convexTest>, path: string, purpose: "overdue-query" | "reminder-results", payload: unknown) {
  const body = JSON.stringify(payload);
  const { timestamp, signature } = await sign(N8N_SECRET, purpose, body);
  return t.fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json", "x-lendloop-timestamp": timestamp, "x-lendloop-signature": signature },
    body,
  });
}

describe("duplicate prevention", () => {
  it("a borrower cannot file the same pending request twice", async () => {
    const t = convexTest(schema, modules);
    const alice = t.withIdentity({ tokenIdentifier: "test|alice", givenName: "Alice" });
    const bob = t.withIdentity({ tokenIdentifier: "test|bob", givenName: "Bob" });
    await alice.mutation(api.users.store, {});
    await bob.mutation(api.users.store, {});
    const toolId = await alice.mutation(api.tools.create, { name: "Saw", category: "Hand tools", condition: "OK", description: "" });
    const args = { toolId, startDate: iso(START + DAY), endDate: iso(START + 2 * DAY) };
    await bob.mutation(api.loans.request, args);
    await expect(bob.mutation(api.loans.request, args)).rejects.toThrow(/ALREADY_REQUESTED/);
  });

  it("overlapping loans cannot both be approved", async () => {
    const t = convexTest(schema, modules);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("ok")));
    const alice = t.withIdentity({ tokenIdentifier: "test|alice", givenName: "Alice" });
    const bob = t.withIdentity({ tokenIdentifier: "test|bob", givenName: "Bob" });
    const carol = t.withIdentity({ tokenIdentifier: "test|carol", givenName: "Carol" });
    for (const u of [alice, bob, carol]) await u.mutation(api.users.store, {});
    const toolId = await alice.mutation(api.tools.create, { name: "Saw", category: "Hand tools", condition: "OK", description: "" });
    const l1 = await bob.mutation(api.loans.request, { toolId, startDate: iso(START + DAY), endDate: iso(START + 3 * DAY) });
    const l2 = await carol.mutation(api.loans.request, { toolId, startDate: iso(START + 2 * DAY), endDate: iso(START + 4 * DAY) });
    await alice.mutation(api.loans.approve, { loanId: l1 });
    await expect(alice.mutation(api.loans.approve, { loanId: l2 })).rejects.toThrow(/DATES_UNAVAILABLE/);
  });

  it("reminder write-back is idempotent when n8n retries it", async () => {
    const { t, loanId, bob } = await overdueSetup();
    const runDate = iso(START + 5 * DAY);
    const payload = { runDate, results: [{ loanId, status: "sent" }] };

    const first = await signedFetch(t, "/n8n/reminder-results", "reminder-results", payload);
    expect(await first.json()).toEqual({ recorded: 1, duplicates: 0, unknown: 0 });
    // Retry (new timestamp/signature, same content), e.g. after a timeout.
    const second = await signedFetch(t, "/n8n/reminder-results", "reminder-results", payload);
    expect(await second.json()).toEqual({ recorded: 0, duplicates: 1, unknown: 0 });

    const events = await t.run((ctx) => ctx.db.query("automationEvents").collect());
    expect(events.filter((e) => e.kind === "reminder_sent")).toHaveLength(1);
    const [loan] = await bob.query(api.loans.myRequests, {});
    expect(loan.automation.map((a) => a.kind)).toContain("reminder_sent");
  });

  it("a loan reminded today is not returned again by the overdue query", async () => {
    const { t, loanId } = await overdueSetup();
    const before = await (await signedFetch(t, "/n8n/overdue-loans", "overdue-query", {})).json();
    expect(before.loans).toHaveLength(1);
    expect(before.loans[0]).toEqual({
      loanId,
      toolName: "Ladder",
      endDate: iso(START + 2 * DAY),
      daysOverdue: 3,
      borrower: { firstName: "Bob", email: "bob@example.test" },
    });

    await t.mutation(internal.automation.recordReminderResults, { runDate: before.asOf, results: [{ loanId, status: "sent" }] });
    const after = await (await signedFetch(t, "/n8n/overdue-loans", "overdue-query", {})).json();
    expect(after.loans).toHaveLength(0);

    // A failed send does NOT suppress the next attempt.
    vi.setSystemTime(START + 6 * DAY);
    await t.mutation(internal.automation.recordReminderResults, { runDate: iso(START + 6 * DAY), results: [{ loanId, status: "failed", error: "smtp down" }] });
    const nextDay = await (await signedFetch(t, "/n8n/overdue-loans", "overdue-query", {})).json();
    expect(nextDay.loans).toHaveLength(1);
  });

  it("unsigned, stale or wrongly signed calls are rejected and write nothing", async () => {
    const { t, loanId } = await overdueSetup();
    const body = JSON.stringify({ runDate: iso(START + 5 * DAY), results: [{ loanId, status: "sent" }] });
    const unsigned = await t.fetch("/n8n/reminder-results", { method: "POST", body });
    expect(unsigned.status).toBe(401);

    const stale = await sign(N8N_SECRET, "reminder-results", body, Math.floor(Date.now() / 1000) - 3600);
    const staleRes = await t.fetch("/n8n/reminder-results", {
      method: "POST",
      headers: { "x-lendloop-timestamp": stale.timestamp, "x-lendloop-signature": stale.signature },
      body,
    });
    expect(staleRes.status).toBe(401);

    // Valid signature but for the other endpoint.
    const wrong = await sign(N8N_SECRET, "overdue-query", body);
    const wrongRes = await t.fetch("/n8n/reminder-results", {
      method: "POST",
      headers: { "x-lendloop-timestamp": wrong.timestamp, "x-lendloop-signature": wrong.signature },
      body,
    });
    expect(wrongRes.status).toBe(401);

    const events = await t.run((ctx) => ctx.db.query("automationEvents").collect());
    expect(events.filter((e) => e.kind === "reminder_sent")).toHaveLength(0);
  });

  it("fails closed (503) when the inbound secret is not configured", async () => {
    const { t } = await overdueSetup();
    delete process.env.N8N_TO_CONVEX_SECRET;
    const res = await t.fetch("/n8n/overdue-loans", { method: "POST", body: "{}" });
    expect(res.status).toBe(503);
  });
});

describe("outbound webhook (Convex -> n8n)", () => {
  it("sends one signed, minimal payload per event and records it once", async () => {
    const fetchMock = vi.fn(async () => new Response("ok", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const t = convexTest(schema, modules);
    const alice = t.withIdentity({ tokenIdentifier: "test|alice", givenName: "Alice", email: "alice@example.test" });
    const bob = t.withIdentity({ tokenIdentifier: "test|bob", givenName: "Bob", email: "bob@example.test" });
    await alice.mutation(api.users.store, {});
    await bob.mutation(api.users.store, {});
    const toolId = await alice.mutation(api.tools.create, { name: "Drill", category: "Power tools", condition: "OK", description: "secret description" });
    const loanId = await bob.mutation(api.loans.request, { toolId, startDate: iso(START + DAY), endDate: iso(START + 2 * DAY) });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const headers = init.headers as Record<string, string>;
    expect(headers["x-lendloop-signature"]).toMatch(/^v1=[0-9a-f]{64}$/);
    const payload = JSON.parse(init.body as string);
    // The lender is notified of a new request; borrower's email is not sent.
    expect(payload.recipient).toEqual({ role: "lender", firstName: "Alice", email: "alice@example.test" });
    expect(init.body).not.toContain("bob@example.test");
    expect(init.body).not.toContain("secret description");

    // A duplicate success report (e.g. two concurrent deliveries) adds no second history row.
    const [row] = await t.run((ctx) => ctx.db.query("outbox").collect());
    await t.run(async (ctx) => ctx.db.patch(row._id, { status: "pending" }));
    await t.mutation(internal.notifications.recordAttempt, { outboxId: row._id, ok: true });
    const sent = await t.run((ctx) => ctx.db.query("automationEvents").collect());
    expect(sent.filter((e) => e.kind === "notification_sent" && e.loanId === loanId)).toHaveLength(1);
  });

  it("retries with backoff, then dead-letters visibly instead of failing silently", async () => {
    const fetchMock = vi.fn(async () => new Response("down", { status: 502 }));
    vi.stubGlobal("fetch", fetchMock);
    const t = convexTest(schema, modules);
    const alice = t.withIdentity({ tokenIdentifier: "test|alice", givenName: "Alice", email: "a@example.test" });
    const bob = t.withIdentity({ tokenIdentifier: "test|bob", givenName: "Bob", email: "b@example.test" });
    const admin = t.withIdentity({ tokenIdentifier: "test|admin", givenName: "Admin" });
    for (const u of [alice, bob, admin]) await u.mutation(api.users.store, {});
    await t.mutation(internal.users.setRole, { tokenIdentifier: "test|admin", role: "admin" });
    const toolId = await alice.mutation(api.tools.create, { name: "Drill", category: "Power tools", condition: "OK", description: "" });
    await bob.mutation(api.loans.request, { toolId, startDate: iso(START + DAY), endDate: iso(START + 2 * DAY) });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(fetchMock).toHaveBeenCalledTimes(MAX_ATTEMPTS);
    const failed = await admin.query(api.notifications.adminFailedDeliveries, {});
    expect(failed).toHaveLength(1);
    expect(failed[0]).toMatchObject({ attempts: MAX_ATTEMPTS, lastError: "HTTP 502" });

    // Admin retry succeeds once n8n is back.
    fetchMock.mockImplementation(async () => new Response("ok", { status: 200 }));
    await admin.mutation(api.notifications.adminRetryDelivery, { outboxId: failed[0]._id });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await admin.query(api.notifications.adminFailedDeliveries, {})).toHaveLength(0);
  });
});
