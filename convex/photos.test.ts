import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { inspectJpeg, MAX_PHOTO_BYTES } from "./lib/photo";
import { ORPHAN_AFTER_MS, ORPHAN_PAGE_SIZE } from "./photos";
import schema from "./schema";
import { modules } from "./test.setup";

// Minimal JPEG byte streams: SOI, header segments, SOS, a few data bytes, EOI.
const seg = (marker: number, payload: number[]) => [0xff, marker, (payload.length + 2) >> 8, (payload.length + 2) & 0xff, ...payload];
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
const JFIF = seg(0xe0, [...ascii("JFIF"), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
const ICC = seg(0xe2, [...ascii("ICC_PROFILE"), 0, 1, 1]);
const EXIF = seg(0xe1, [...ascii("Exif"), 0, 0, 0x4d, 0x4d, 0, 0x2a]); // where GPS tags would live
const XMP = seg(0xe1, ascii("http://ns.adobe.com/xap/1.0/\0<x:xmpmeta/>"));
const IPTC = seg(0xed, ascii("Photoshop 3.0\0"));
const jpeg = (...segments: number[][]) => new Uint8Array([0xff, 0xd8, ...segments.flat(), ...seg(0xda, [1, 2, 3]), 9, 9, 0xff, 0xd9]);

describe("inspectJpeg", () => {
  it("accepts a plain JPEG, with or without a colour profile", () => {
    expect(inspectJpeg(jpeg(JFIF))).toBeNull();
    expect(inspectJpeg(jpeg(JFIF, ICC))).toBeNull();
  });
  it("refuses EXIF, XMP and IPTC metadata", () => {
    expect(inspectJpeg(jpeg(JFIF, EXIF))).toBe("PHOTO_HAS_METADATA");
    expect(inspectJpeg(jpeg(EXIF))).toBe("PHOTO_HAS_METADATA");
    expect(inspectJpeg(jpeg(JFIF, XMP))).toBe("PHOTO_HAS_METADATA");
    expect(inspectJpeg(jpeg(JFIF, IPTC))).toBe("PHOTO_HAS_METADATA");
  });
  it("refuses non-JPEG, truncated and oversized input", () => {
    expect(inspectJpeg(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]))).toBe("PHOTO_NOT_JPEG"); // PNG
    expect(inspectJpeg(new TextEncoder().encode("<svg onload=alert(1)>"))).toBe("PHOTO_NOT_JPEG");
    expect(inspectJpeg(new Uint8Array([0xff, 0xd8, ...JFIF]))).toBe("PHOTO_NOT_JPEG"); // no image data
    const big = new Uint8Array(MAX_PHOTO_BYTES + 1);
    big.set(jpeg(JFIF));
    expect(inspectJpeg(big)).toBe("PHOTO_TOO_LARGE");
  });
});

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

async function setup() {
  const t = convexTest(schema, modules);
  const alice = t.withIdentity({ tokenIdentifier: "test|alice", givenName: "Alice", email: "alice@example.test" });
  const bob = t.withIdentity({ tokenIdentifier: "test|bob", givenName: "Bob", email: "bob@example.test" });
  await alice.mutation(api.users.store, {});
  await bob.mutation(api.users.store, {});
  const toolId = await alice.mutation(api.tools.create, { name: "Drill", category: "Power tools", condition: "OK", description: "" });
  const upload = (bytes: Uint8Array) =>
    t.run((ctx) => ctx.storage.store(new Blob([bytes.slice().buffer as ArrayBuffer], { type: "image/jpeg" })));
  const fileExists = (id: Id<"_storage">) => t.run(async (ctx) => (await ctx.db.system.get(id)) !== null);
  const photoOf = (id: Id<"tools">) => t.run(async (ctx) => (await ctx.db.get(id))!.photoId ?? null);
  return { t, alice, bob, toolId, upload, fileExists, photoOf };
}

describe("setPhoto", () => {
  it("attaches a clean JPEG; members see a URL, the public page does not", async () => {
    const { t, alice, bob, toolId, upload, photoOf } = await setup();
    const id = await upload(jpeg(JFIF));
    await alice.action(api.photos.setPhoto, { toolId, storageId: id });
    expect(await photoOf(toolId)).toBe(id);

    const forBob = await bob.query(api.tools.listForMembers, {});
    expect(forBob[0].photoUrl).toEqual(expect.any(String));
    const pub = await t.query(api.tools.listPublic, {});
    expect(Object.keys(pub[0]).sort()).toEqual(["_id", "category", "name"]);
  });

  it("refuses a photo with EXIF and deletes the upload", async () => {
    const { alice, toolId, upload, fileExists, photoOf } = await setup();
    const id = await upload(jpeg(JFIF, EXIF));
    await expect(alice.action(api.photos.setPhoto, { toolId, storageId: id })).rejects.toThrow(/PHOTO_HAS_METADATA/);
    expect(await fileExists(id)).toBe(false);
    expect(await photoOf(toolId)).toBeNull();
  });

  it("only the owner can set a photo; signed-out callers are refused", async () => {
    const { t, bob, toolId, upload } = await setup();
    const id = await upload(jpeg(JFIF));
    await expect(bob.action(api.photos.setPhoto, { toolId, storageId: id })).rejects.toThrow(/FORBIDDEN/);
    await expect(t.action(api.photos.setPhoto, { toolId, storageId: id })).rejects.toThrow(/UNAUTHENTICATED/);
    await expect(t.mutation(api.photos.generateUploadUrl, {})).rejects.toThrow(/UNAUTHENTICATED/);
  });

  it("can't be used to delete someone else's photo by passing its id", async () => {
    const { alice, bob, toolId, upload, fileExists, photoOf } = await setup();
    const alicePhoto = await upload(jpeg(JFIF));
    await alice.action(api.photos.setPhoto, { toolId, storageId: alicePhoto });
    const bobTool = await bob.mutation(api.tools.create, { name: "Saw", category: "Hand tools", condition: "OK", description: "" });

    await expect(bob.action(api.photos.setPhoto, { toolId: bobTool, storageId: alicePhoto })).rejects.toThrow(/FORBIDDEN/);
    expect(await fileExists(alicePhoto)).toBe(true);
    expect(await photoOf(toolId)).toBe(alicePhoto);
  });

  it("replacing, removing and deleting the listing delete the old files", async () => {
    const { alice, toolId, upload, fileExists, photoOf } = await setup();
    const first = await upload(jpeg(JFIF));
    await alice.action(api.photos.setPhoto, { toolId, storageId: first });
    const second = await upload(jpeg(JFIF, ICC));
    await alice.action(api.photos.setPhoto, { toolId, storageId: second });
    expect(await fileExists(first)).toBe(false);

    await alice.mutation(api.photos.removePhoto, { toolId });
    expect(await fileExists(second)).toBe(false);
    expect(await photoOf(toolId)).toBeNull();

    const third = await upload(jpeg(JFIF));
    await alice.action(api.photos.setPhoto, { toolId, storageId: third });
    await alice.mutation(api.tools.remove, { toolId });
    expect(await fileExists(third)).toBe(false);
  });
});

describe("cleanupOrphans", () => {
  it("deletes uploads never attached after an hour, keeps attached and recent ones", async () => {
    const { t, alice, toolId, upload, fileExists } = await setup();
    const attached = await upload(jpeg(JFIF));
    await alice.action(api.photos.setPhoto, { toolId, storageId: attached });
    const orphan = await upload(jpeg(JFIF));

    vi.advanceTimersByTime(ORPHAN_AFTER_MS + 1000);
    const recent = await upload(jpeg(JFIF));
    expect(await t.mutation(internal.photos.cleanupOrphans, {})).toBe(1);
    expect(await fileExists(orphan)).toBe(false);
    expect(await fileExists(attached)).toBe(true);
    expect(await fileExists(recent)).toBe(true);
  });

  it("reaches orphans behind more than a page of attached photos", async () => {
    const { t, toolId, upload, fileExists } = await setup();
    // More attached files than one page, all older than the orphan.
    const ids: Id<"_storage">[] = [];
    for (let i = 0; i < ORPHAN_PAGE_SIZE + 5; i++) ids.push(await upload(jpeg(JFIF)));
    await t.run(async (ctx) => {
      const tool = (await ctx.db.get(toolId))!;
      for (const photoId of ids) await ctx.db.insert("tools", { ...tool, _id: undefined, _creationTime: undefined, photoId } as never);
    });
    const orphan = await upload(jpeg(JFIF));
    vi.advanceTimersByTime(ORPHAN_AFTER_MS + 1000);

    expect(await t.mutation(internal.photos.cleanupOrphans, {})).toBe(0); // first page: all attached
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await fileExists(orphan)).toBe(false);
    expect(await fileExists(ids[0])).toBe(true);
  });
});
