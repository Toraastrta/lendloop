// HMAC-SHA256 request signing shared by both directions (Convex <-> n8n).
//
// Signed string:  "v1:<purpose>:<unixSeconds>:<rawBody>"
// Headers:        X-LendLoop-Timestamp: <unixSeconds>
//                 X-LendLoop-Signature: v1=<hex hmac>
//
// `purpose` binds a signature to one endpoint, so a captured request for
// "overdue-query" cannot be replayed against "reminder-results".
// The timestamp is inside the signature and must be within
// MAX_SKEW_SECONDS of the receiver's clock, which limits replay.

export const SIGNATURE_HEADER = "x-lendloop-signature";
export const TIMESTAMP_HEADER = "x-lendloop-timestamp";
export const MAX_SKEW_SECONDS = 300;

export type Purpose = "loan-event" | "overdue-query" | "reminder-results";

const encoder = new TextEncoder();

async function importKey(secret: string, usage: "sign" | "verify") {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    [usage],
  );
}

function canonical(purpose: Purpose, timestamp: string, body: string) {
  return `v1:${purpose}:${timestamp}:${body}`;
}

function toHex(buf: ArrayBuffer) {
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}

function fromHex(hex: string): Uint8Array | null {
  if (hex.length === 0 || hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex)) return null;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export async function sign(
  secret: string,
  purpose: Purpose,
  body: string,
  nowSeconds = Math.floor(Date.now() / 1000),
) {
  const timestamp = String(nowSeconds);
  const key = await importKey(secret, "sign");
  const mac = await crypto.subtle.sign("HMAC", key, encoder.encode(canonical(purpose, timestamp, body)));
  return { timestamp, signature: `v1=${toHex(mac)}` };
}

export type VerifyResult =
  | { ok: true }
  | { ok: false; reason: "missing_secret" | "missing_headers" | "bad_timestamp" | "stale" | "bad_signature" };

export async function verify(args: {
  secret: string | undefined;
  purpose: Purpose;
  body: string;
  timestamp: string | null;
  signature: string | null;
  nowSeconds?: number;
}): Promise<VerifyResult> {
  // Fail closed: an unset secret must never mean "accept everything".
  if (!args.secret) return { ok: false, reason: "missing_secret" };
  if (!args.timestamp || !args.signature) return { ok: false, reason: "missing_headers" };
  if (!/^\d{1,12}$/.test(args.timestamp)) return { ok: false, reason: "bad_timestamp" };

  const now = args.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (Math.abs(now - Number(args.timestamp)) > MAX_SKEW_SECONDS) {
    return { ok: false, reason: "stale" };
  }

  const match = /^v1=([0-9a-fA-F]+)$/.exec(args.signature.trim());
  const mac = match ? fromHex(match[1]) : null;
  if (!mac) return { ok: false, reason: "bad_signature" };

  // crypto.subtle.verify compares the MAC in constant time, so we never
  // compare signature strings with === (which can leak timing).
  const key = await importKey(args.secret, "verify");
  const ok = await crypto.subtle.verify(
    "HMAC",
    key,
    mac as Uint8Array<ArrayBuffer>,
    encoder.encode(canonical(args.purpose, args.timestamp, args.body)),
  );
  return ok ? { ok: true } : { ok: false, reason: "bad_signature" };
}
