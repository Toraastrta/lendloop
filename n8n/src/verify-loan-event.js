// Verifies the HMAC signature Convex puts on every loan event.
// Signed string: "v1:loan-event:<unixSeconds>:<rawBody>" (see convex/lib/hmac.ts).
// The secret comes from the container environment, never from this file.
const crypto = require('crypto');
const MAX_SKEW_SECONDS = 300;

const item = $input.first();
const headers = item.json.headers || {};
const secret = $env.LENDLOOP_CONVEX_TO_N8N_SECRET;
const reject = (reason) => [{ json: { valid: false, reason } }];

// Use the exact bytes that were signed, not a re-serialised JSON object.
let raw = '';
if (item.binary && item.binary.data) {
  raw = (await this.helpers.getBinaryDataBuffer(0, 'data')).toString('utf8');
}

if (!secret) return reject('missing_secret'); // fail closed
const ts = String(headers['x-lendloop-timestamp'] || '');
const sig = String(headers['x-lendloop-signature'] || '');
if (!/^\d{1,12}$/.test(ts) || !sig) return reject('missing_headers');
if (Math.abs(Math.floor(Date.now() / 1000) - Number(ts)) > MAX_SKEW_SECONDS) return reject('stale');

const m = /^v1=([0-9a-f]{64})$/i.exec(sig.trim());
if (!m) return reject('bad_signature');
const expected = crypto.createHmac('sha256', secret).update(`v1:loan-event:${ts}:${raw}`).digest();
const given = Buffer.from(m[1], 'hex');
// Constant-time comparison (both buffers are 32 bytes here).
if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return reject('bad_signature');

let payload;
try {
  payload = JSON.parse(raw);
} catch (e) {
  return reject('invalid_json');
}
return [{ json: { valid: true, payload } }];
