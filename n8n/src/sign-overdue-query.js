// Signs the request to Convex. Secret and URL come from the environment.
const crypto = require('crypto');
const secret = $env.LENDLOOP_N8N_TO_CONVEX_SECRET;
const base = $env.LENDLOOP_CONVEX_SITE_URL;
if (!secret || !base) throw new Error('LENDLOOP_N8N_TO_CONVEX_SECRET / LENDLOOP_CONVEX_SITE_URL not set');
const body = JSON.stringify({ requestedAt: new Date().toISOString() });
const ts = String(Math.floor(Date.now() / 1000));
const sig = 'v1=' + crypto.createHmac('sha256', secret).update(`v1:overdue-query:${ts}:${body}`).digest('hex');
return [{ json: { url: `${base}/n8n/overdue-loans`, body, ts, sig } }];
