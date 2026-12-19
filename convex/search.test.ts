import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api, internal } from "./_generated/api";
import schema from "./schema";
import { modules } from "./test.setup";

async function setup() {
  const t = convexTest(schema, modules);
  const alice = t.withIdentity({ tokenIdentifier: "test|alice", givenName: "Alice", email: "alice@example.test" });
  const bob = t.withIdentity({ tokenIdentifier: "test|bob", givenName: "Bob", email: "bob@example.test" });
  await alice.mutation(api.users.store, {});
  await bob.mutation(api.users.store, {});
  const add = (name: string, category: string, description = "") =>
    alice.mutation(api.tools.create, { name, category, condition: "OK", description });
  await add("Cordless drill", "Power tools", "Comes with masonry bits");
  await add("Hedge trimmer", "Garden", "Petrol, heavy");
  await add("Drill press", "Other", "");
  return { t, alice, bob, add };
}
const names = (rows: { name: string }[]) => rows.map((r) => r.name).sort();

describe("search", () => {
  it("public search matches names only and still returns name + category only", async () => {
    const { t } = await setup();
    expect(names(await t.query(api.tools.listPublic, { q: "drill" }))).toEqual(["Cordless drill", "Drill press"]);
    // "masonry" is only in a description: signed-out visitors must not be able to probe descriptions.
    expect(await t.query(api.tools.listPublic, { q: "masonry" })).toEqual([]);
    const [row] = await t.query(api.tools.listPublic, { q: "hedge" });
    expect(Object.keys(row).sort()).toEqual(["_id", "category", "name"]);
  });

  it("members search names and descriptions", async () => {
    const { bob } = await setup();
    expect(names(await bob.query(api.tools.listForMembers, { q: "masonry" }))).toEqual(["Cordless drill"]);
    expect(names(await bob.query(api.tools.listForMembers, { q: "petrol" }))).toEqual(["Hedge trimmer"]);
  });

  it("combines with the category filter; blank query lists everything", async () => {
    const { t, bob } = await setup();
    expect(names(await t.query(api.tools.listPublic, { q: "drill", category: "Power tools" }))).toEqual(["Cordless drill"]);
    expect(await bob.query(api.tools.listForMembers, { q: "   " })).toHaveLength(3);
  });

  it("editing a listing updates what it can be found by", async () => {
    const { alice, bob } = await setup();
    const id = await alice.mutation(api.tools.create, { name: "Ladder", category: "Ladders", condition: "OK", description: "" });
    expect(await bob.query(api.tools.listForMembers, { q: "telescopic" })).toEqual([]);
    await alice.mutation(api.tools.update, { toolId: id, name: "Ladder", category: "Ladders", condition: "OK", description: "Telescopic, 3.8 m" });
    expect(names(await bob.query(api.tools.listForMembers, { q: "telescopic" }))).toEqual(["Ladder"]);
  });

  it("backfill fills searchText for older listings and is idempotent", async () => {
    const { t, bob } = await setup();
    await t.run(async (ctx) => {
      const owner = (await ctx.db.query("users").first())!;
      await ctx.db.insert("tools", { ownerId: owner._id, name: "Old saw", category: "Hand tools", condition: "OK", description: "Japanese pull saw" });
    });
    expect(await bob.query(api.tools.listForMembers, { q: "japanese" })).toEqual([]);
    expect(await t.mutation(internal.tools.backfillSearchText, {})).toBe(1);
    expect(await t.mutation(internal.tools.backfillSearchText, {})).toBe(0);
    expect(names(await bob.query(api.tools.listForMembers, { q: "japanese" }))).toEqual(["Old saw"]);
  });
});

describe("tools.detail (Browse dialog)", () => {
  it("members only; no owner identity; booked dates without borrower names", async () => {
    const { t, alice, bob, add } = await setup();
    const toolId = await add("Tile cutter", "Hand tools", "Up to 60 cm");
    await expect(t.query(api.tools.detail, { toolId })).rejects.toThrow(/UNAUTHENTICATED/);

    const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
    const carol = t.withIdentity({ tokenIdentifier: "test|carol", givenName: "Carol", email: "carol@example.test" });
    await carol.mutation(api.users.store, {});
    const booked = await carol.mutation(api.loans.request, { toolId, startDate: day(5), endDate: day(7) });
    await alice.mutation(api.loans.approve, { loanId: booked });
    await bob.mutation(api.loans.request, { toolId, startDate: day(10), endDate: day(11) }); // pending: not shown as booked

    const d = (await bob.query(api.tools.detail, { toolId }))!;
    expect(d).toMatchObject({ name: "Tile cutter", description: "Up to 60 cm", isMine: false, hasPendingRequest: true });
    expect(d.booked).toEqual([{ startDate: day(5), endDate: day(7), untilReturned: false }]);
    const json = JSON.stringify(d);
    for (const leak of ["Alice", "Carol", "ownerId", "borrower", "@"]) expect(json).not.toContain(leak);

    expect((await alice.query(api.tools.detail, { toolId }))!.isMine).toBe(true);
  });

  it("admin listing list is admin-only and names the owner", async () => {
    const { t, bob } = await setup();
    await expect(bob.query(api.tools.adminListAll, {})).rejects.toThrow(/FORBIDDEN/);
    await t.run(async (ctx) => {
      const u = (await ctx.db.query("users").collect()).find((x) => x.name === "Bob")!;
      await ctx.db.patch(u._id, { role: "admin" });
    });
    const rows = await bob.query(api.tools.adminListAll, {});
    expect(rows).toHaveLength(3);
    expect(rows.every((r) => r.ownerName === "Alice")).toBe(true);
  });

  it("returns null (does not throw) once the listing is deleted", async () => {
    const { alice, bob, add } = await setup();
    const toolId = await add("Short-lived", "Other");
    await alice.mutation(api.tools.remove, { toolId });
    expect(await bob.query(api.tools.detail, { toolId })).toBeNull();
  });
});
