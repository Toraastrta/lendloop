import { describe, expect, it } from "vitest";
import { MAX_SKEW_SECONDS, sign, verify } from "./hmac";

const SECRET = "test-secret-not-real";
const NOW = 1_800_000_000;
const body = JSON.stringify({ hello: "world" });

async function signed(overrides: Partial<Parameters<typeof verify>[0]> = {}) {
  const s = await sign(SECRET, "reminder-results", body, NOW);
  return verify({
    secret: SECRET,
    purpose: "reminder-results",
    body,
    timestamp: s.timestamp,
    signature: s.signature,
    nowSeconds: NOW,
    ...overrides,
  });
}

describe("HMAC verification", () => {
  it("accepts a correctly signed request", async () => {
    expect(await signed()).toEqual({ ok: true });
  });

  it("matches an independently computed HMAC (format check)", async () => {
    // Same algorithm the n8n Code node uses: hex(HMAC-SHA256("v1:<purpose>:<ts>:<body>")).
    const { createHmac } = await import("node:crypto");
    const expected = createHmac("sha256", SECRET).update(`v1:reminder-results:${NOW}:${body}`).digest("hex");
    const s = await sign(SECRET, "reminder-results", body, NOW);
    expect(s.signature).toBe(`v1=${expected}`);
  });

  it("rejects a tampered body", async () => {
    expect(await signed({ body: body.replace("world", "w0rld") })).toEqual({ ok: false, reason: "bad_signature" });
  });

  it("rejects the wrong secret", async () => {
    expect(await signed({ secret: "other-secret" })).toEqual({ ok: false, reason: "bad_signature" });
  });

  it("rejects a signature made for another endpoint (purpose binding)", async () => {
    expect(await signed({ purpose: "overdue-query" })).toEqual({ ok: false, reason: "bad_signature" });
  });

  it("rejects replays outside the timestamp window, both directions", async () => {
    expect(await signed({ nowSeconds: NOW + MAX_SKEW_SECONDS + 1 })).toEqual({ ok: false, reason: "stale" });
    expect(await signed({ nowSeconds: NOW - MAX_SKEW_SECONDS - 1 })).toEqual({ ok: false, reason: "stale" });
    expect(await signed({ nowSeconds: NOW + MAX_SKEW_SECONDS })).toEqual({ ok: true });
  });

  it("rejects a timestamp changed after signing", async () => {
    expect(await signed({ timestamp: String(NOW + 1) })).toEqual({ ok: false, reason: "bad_signature" });
  });

  it("fails closed when the secret is not configured", async () => {
    expect(await signed({ secret: undefined })).toEqual({ ok: false, reason: "missing_secret" });
    expect(await signed({ secret: "" })).toEqual({ ok: false, reason: "missing_secret" });
  });

  it("rejects missing or malformed headers", async () => {
    expect(await signed({ signature: null })).toEqual({ ok: false, reason: "missing_headers" });
    expect(await signed({ timestamp: null })).toEqual({ ok: false, reason: "missing_headers" });
    expect(await signed({ timestamp: "12abc" })).toEqual({ ok: false, reason: "bad_timestamp" });
    expect(await signed({ signature: "v1=zz" })).toEqual({ ok: false, reason: "bad_signature" });
    expect(await signed({ signature: "sha256=abcd" })).toEqual({ ok: false, reason: "bad_signature" });
    expect(await signed({ signature: "v1=abcd" })).toEqual({ ok: false, reason: "bad_signature" });
  });
});
