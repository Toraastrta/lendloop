import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api, internal } from "./_generated/api";
import schema from "./schema";
import { modules } from "./test.setup";

const future = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

async function setup() {
  const t = convexTest(schema, modules);
  const as = (name: string) =>
    t.withIdentity({ tokenIdentifier: `test|${name}`, subject: name, givenName: name, email: `${name}@example.test` });
  const alice = as("alice"); // lender
  const bob = as("bob"); // borrower
  const mallory = as("mallory"); // unrelated user
  const admin = as("admin");
  for (const u of [alice, bob, mallory, admin]) await u.mutation(api.users.store, {});
  await t.mutation(internal.users.setRole, { tokenIdentifier: "test|admin", role: "admin" });

  const toolId = await alice.mutation(api.tools.create, {
    name: "Cordless drill",
    category: "Power tools",
    condition: "Good",
    description: "18V, two batteries",
  });
  const loanId = await bob.mutation(api.loans.request, { toolId, startDate: future(1), endDate: future(3) });
  return { t, alice, bob, mallory, admin, toolId, loanId };
}

describe("authorization is enforced inside Convex functions", () => {
  it("anonymous callers cannot write", async () => {
    const { t, toolId } = await setup();
    await expect(
      t.mutation(api.tools.create, { name: "x", category: "Garden", condition: "ok", description: "" }),
    ).rejects.toThrow(/UNAUTHENTICATED/);
    await expect(t.mutation(api.tools.remove, { toolId })).rejects.toThrow(/UNAUTHENTICATED/);
  });

  it("public listing exposes name and category only", async () => {
    const { t } = await setup();
    const list = await t.query(api.tools.listPublic, {});
    expect(list).toHaveLength(1);
    expect(Object.keys(list[0]).sort()).toEqual(["_id", "category", "name"]);
  });

  it("member listing does not expose the owner's identity", async () => {
    const { bob } = await setup();
    const [tool] = await bob.query(api.tools.listForMembers, {});
    expect(tool).not.toHaveProperty("ownerId");
    expect(JSON.stringify(tool)).not.toContain("alice");
  });

  it("users cannot edit or delete someone else's listing", async () => {
    const { mallory, toolId } = await setup();
    await expect(
      mallory.mutation(api.tools.update, { toolId, name: "mine now", category: "Garden", condition: "ok", description: "" }),
    ).rejects.toThrow(/FORBIDDEN/);
    await expect(mallory.mutation(api.tools.remove, { toolId })).rejects.toThrow(/FORBIDDEN/);
  });

  it("only the lender can approve, reject or mark returned", async () => {
    const { bob, mallory, admin, alice, loanId } = await setup();
    for (const caller of [bob, mallory, admin]) {
      await expect(caller.mutation(api.loans.approve, { loanId })).rejects.toThrow(/FORBIDDEN/);
      await expect(caller.mutation(api.loans.reject, { loanId })).rejects.toThrow(/FORBIDDEN/);
    }
    await alice.mutation(api.loans.approve, { loanId });
    await expect(bob.mutation(api.loans.markReturned, { loanId })).rejects.toThrow(/FORBIDDEN/);
    await alice.mutation(api.loans.markReturned, { loanId });
  });

  it("status transitions are validated server-side", async () => {
    const { alice, loanId } = await setup();
    await expect(alice.mutation(api.loans.markReturned, { loanId })).rejects.toThrow(/INVALID_TRANSITION/);
    await alice.mutation(api.loans.reject, { loanId });
    await expect(alice.mutation(api.loans.approve, { loanId })).rejects.toThrow(/INVALID_TRANSITION/);
  });

  it("users cannot borrow their own tool", async () => {
    const { alice, toolId } = await setup();
    await expect(
      alice.mutation(api.loans.request, { toolId, startDate: future(1), endDate: future(2) }),
    ).rejects.toThrow(/CANNOT_BORROW_OWN_TOOL/);
  });

  it("users only see loans they are part of", async () => {
    const { bob, alice, mallory } = await setup();
    expect(await bob.query(api.loans.myRequests, {})).toHaveLength(1);
    expect(await alice.query(api.loans.incoming, {})).toHaveLength(1);
    expect(await mallory.query(api.loans.myRequests, {})).toHaveLength(0);
    expect(await mallory.query(api.loans.incoming, {})).toHaveLength(0);
  });

  it("admin-only functions reject regular users", async () => {
    const { bob } = await setup();
    const me = await bob.query(api.users.me, {});
    await expect(bob.query(api.loans.adminListAll, {})).rejects.toThrow(/FORBIDDEN/);
    await expect(bob.query(api.users.adminList, {})).rejects.toThrow(/FORBIDDEN/);
    await expect(bob.query(api.notifications.adminFailedDeliveries, {})).rejects.toThrow(/FORBIDDEN/);
    await expect(bob.mutation(api.users.setTrustedLender, { userId: me!._id, trusted: true })).rejects.toThrow(/FORBIDDEN/);
  });

  it("a user cannot make themselves admin through store()", async () => {
    const { bob } = await setup();
    await bob.mutation(api.users.store, {});
    expect((await bob.query(api.users.me, {}))?.role).toBe("user");
  });

  it("admin can see all loans, mark Trusted Lender and delete any listing", async () => {
    const { admin, alice, bob, toolId } = await setup();
    expect(await admin.query(api.loans.adminListAll, {})).toHaveLength(1);
    const aliceUser = await alice.query(api.users.me, {});
    await admin.mutation(api.users.setTrustedLender, { userId: aliceUser!._id, trusted: true });
    const [tool] = await bob.query(api.tools.listForMembers, {});
    expect(tool.trustedLender).toBe(true);
    await admin.mutation(api.tools.remove, { toolId });
    expect(await bob.query(api.tools.listForMembers, {})).toHaveLength(0);
    // Pending request was rejected, history kept with the snapshot name.
    const [loan] = await bob.query(api.loans.myRequests, {});
    expect(loan).toMatchObject({ status: "rejected", toolName: "Cordless drill" });
  });
});
