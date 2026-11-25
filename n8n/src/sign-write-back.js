// Idempotent write-back: Convex keys each result by (loanId, runDate),
// so retrying this request never creates duplicate history.
const crypto = require('crypto');
const secret = $env.LENDLOOP_N8N_TO_CONVEX_SECRET;
const base = $env.LENDLOOP_CONVEX_SITE_URL;
if (!secret || !base) throw new Error('LENDLOOP_N8N_TO_CONVEX_SECRET / LENDLOOP_CONVEX_SITE_URL not set');
const runDate = $('Split overdue loans').first().json.asOf;
const results = $input.all().map((i) => i.json);
const body = JSON.stringify({ runDate, results });
const ts = String(Math.floor(Date.now() / 1000));
const sig = 'v1=' + crypto.createHmac('sha256', secret).update(`v1:reminder-results:${ts}:${body}`).digest('hex');
return [{ json: { url: `${base}/n8n/reminder-results`, body, ts, sig, failed: results.filter((r) => r.status === 'failed').length } }];
