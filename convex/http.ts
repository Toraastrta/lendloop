import { httpRouter } from "convex/server";
import { internal } from "./_generated/api";
import { httpAction } from "./_generated/server";
import { SIGNATURE_HEADER, TIMESTAMP_HEADER, verify, type Purpose } from "./lib/hmac";

// 500 results x ~200 bytes each fits comfortably.
const MAX_BODY_BYTES = 256 * 1024;

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

/** Reads the raw body (signature is over exact bytes) and verifies it.
 *  Returns the body text, or a Response to send back on failure. */
async function authenticate(req: Request, purpose: Purpose): Promise<string | Response> {
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (declared > MAX_BODY_BYTES) return json(413, { error: "too_large" });
  const body = await req.text();
  if (new TextEncoder().encode(body).length > MAX_BODY_BYTES) return json(413, { error: "too_large" });

  const result = await verify({
    secret: process.env.N8N_TO_CONVEX_SECRET,
    purpose,
    body,
    timestamp: req.headers.get(TIMESTAMP_HEADER),
    signature: req.headers.get(SIGNATURE_HEADER),
  });
  if (!result.ok) {
    // Log the reason server-side; the caller only learns "unauthorized".
    console.warn(`[http] rejected ${purpose}: ${result.reason}`);
    return json(result.reason === "missing_secret" ? 503 : 401, { error: "unauthorized" });
  }
  return body;
}

const http = httpRouter();

http.route({
  path: "/n8n/overdue-loans",
  method: "POST",
  handler: httpAction(async (ctx, req) => {
    const body = await authenticate(req, "overdue-query");
    if (body instanceof Response) return body;
    const data = await ctx.runQuery(internal.automation.overdueLoans, {});
    return json(200, data);
  }),
});

http.route({
  path: "/n8n/reminder-results",
  method: "POST",
  handler: httpAction(async (ctx, req) => {
    const body = await authenticate(req, "reminder-results");
    if (body instanceof Response) return body;
    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      return json(400, { error: "invalid_json" });
    }
    const p = parsed as { runDate?: unknown; results?: unknown };
    if (typeof p.runDate !== "string" || !Array.isArray(p.results) || p.results.length > 500) {
      return json(400, { error: "invalid_body" });
    }
    const results = [];
    for (const r of p.results as Array<Record<string, unknown>>) {
      if (typeof r?.loanId !== "string" || (r.status !== "sent" && r.status !== "failed")) {
        return json(400, { error: "invalid_result" });
      }
      results.push({
        loanId: r.loanId,
        status: r.status as "sent" | "failed",
        error: typeof r.error === "string" ? r.error : undefined,
      });
    }
    try {
      const out = await ctx.runMutation(internal.automation.recordReminderResults, { runDate: p.runDate, results });
      return json(200, out);
    } catch (e) {
      console.error("[http] reminder-results failed", e);
      return json(400, { error: "rejected" });
    }
  }),
});

export default http;
