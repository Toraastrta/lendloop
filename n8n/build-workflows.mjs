// Builds n8n/workflows/*.json from the Code-node sources in n8n/src.
// Keeping the JS in real files makes it reviewable; the JSON is the
// importable artifact. Run: node n8n/build-workflows.mjs
// No secrets are written: Code nodes read $env, email nodes reference an
// n8n credential by id/name only.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const code = (f) => readFileSync(join(here, "src", f), "utf8");

const IDS = { loanEvents: "LendLoopLoanEvt1", overdue: "LendLoopOverdue1", errors: "LendLoopErrors01" };
const SMTP = { smtp: { id: "LendLoopSmtp0001", name: "LendLoop SMTP" } };
const FROM = "LendLoop <no-reply@lendloop.local>";
const RETRY = { retryOnFail: true, maxTries: 3, waitBetweenTries: 5000 };

const settings = {
  executionOrder: "v1",
  timezone: "UTC",
  errorWorkflow: IDS.errors,
  // Successful runs contain recipient emails; don't keep them.
  // Failed runs are kept so they can be debugged and retried.
  saveDataSuccessExecution: "none",
  saveDataErrorExecution: "all",
  saveManualExecutions: false,
};

let n = 0;
const node = (name, type, typeVersion, parameters, extra = {}) => ({
  id: `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`,
  name,
  type,
  typeVersion,
  position: [n * 240, 300],
  parameters,
  ...extra,
});
const codeNode = (name, file, mode = "runOnceForAllItems") =>
  node(name, "n8n-nodes-base.code", 2, { mode, jsCode: code(file) });
const ifTrue = (name, expr) =>
  node(name, "n8n-nodes-base.if", 2.2, {
    conditions: {
      options: { caseSensitive: true, leftValue: "", typeValidation: "strict", version: 2 },
      conditions: [
        { id: `cond-${n}`, leftValue: `={{ ${expr} }}`, rightValue: "", operator: { type: "boolean", operation: "true", singleValue: true } },
      ],
      combinator: "and",
    },
    options: {},
  });
const respond = (name, code, body) =>
  node(name, "n8n-nodes-base.respondToWebhook", 1.5, {
    respondWith: "json",
    responseBody: JSON.stringify(body),
    options: { responseCode: code },
  });
const email = (name, extra = {}) =>
  node(
    name,
    "n8n-nodes-base.emailSend",
    2.1,
    {
      fromEmail: FROM,
      toEmail: "={{ $json.to }}",
      subject: "={{ $json.subject }}",
      emailFormat: "text",
      text: "={{ $json.text }}",
      options: { appendAttribution: false },
    },
    { credentials: SMTP, ...RETRY, ...extra },
  );
const signedPost = (name) =>
  node(
    name,
    "n8n-nodes-base.httpRequest",
    4.2,
    {
      method: "POST",
      url: "={{ $json.url }}",
      sendHeaders: true,
      headerParameters: {
        parameters: [
          { name: "x-lendloop-timestamp", value: "={{ $json.ts }}" },
          { name: "x-lendloop-signature", value: "={{ $json.sig }}" },
        ],
      },
      sendBody: true,
      contentType: "raw",
      rawContentType: "application/json",
      body: "={{ $json.body }}",
      options: { timeout: 15000 },
    },
    RETRY,
  );
const link = (pairs) => {
  const c = {};
  for (const [from, to, output = 0] of pairs) {
    c[from] ??= { main: [] };
    while (c[from].main.length <= output) c[from].main.push([]);
    c[from].main[output].push({ node: to, type: "main", index: 0 });
  }
  return c;
};
const workflow = (id, name, nodes, connections) => ({
  id,
  name,
  active: false,
  nodes,
  connections,
  settings,
  pinData: {},
  tags: [],
});

// 1. Loan events: Convex -> signed webhook -> verify -> dedupe -> email
n = 0;
const loanEvents = workflow(
  IDS.loanEvents,
  "LendLoop - Loan event notifications",
  [
    node("Loan event webhook", "n8n-nodes-base.webhook", 2, {
      httpMethod: "POST",
      path: "lendloop-loan-events",
      responseMode: "responseNode",
      options: { rawBody: true },
    }, { webhookId: "6a1f3c2e-0000-4000-8000-00000000e001" }),
    codeNode("Verify signature", "verify-loan-event.js"),
    ifTrue("Signature valid?", "$json.valid"),
    respond("Reject 401", 401, { error: "unauthorized" }),
    codeNode("Prepare notification", "prepare-notification.js"),
    ifTrue("Should send?", "!$json.duplicate && $json.sendable"),
    respond("Ack duplicate/skip", 200, { ok: true, skipped: true }),
    // Short retry: Convex waits for this response (60 s timeout) and retries
    // the whole delivery itself if it fails.
    email("Send notification email", { maxTries: 2, waitBetweenTries: 2000 }),
    codeNode("Mark notified", "mark-notified.js"),
    respond("Ack 200", 200, { ok: true }),
  ],
  link([
    ["Loan event webhook", "Verify signature"],
    ["Verify signature", "Signature valid?"],
    ["Signature valid?", "Prepare notification", 0],
    ["Signature valid?", "Reject 401", 1],
    ["Prepare notification", "Should send?"],
    ["Should send?", "Send notification email", 0],
    ["Should send?", "Ack duplicate/skip", 1],
    ["Send notification email", "Mark notified"],
    ["Mark notified", "Ack 200"],
  ]),
);

// 2. Daily overdue reminders: schedule -> signed fetch -> email each -> signed write-back
n = 0;
const overdue = workflow(
  IDS.overdue,
  "LendLoop - Daily overdue reminders",
  [
    node("Every day 08:00 UTC", "n8n-nodes-base.scheduleTrigger", 1.2, {
      rule: { interval: [{ field: "days", triggerAtHour: 8 }] },
    }),
    // For running on demand from the editor or `n8n execute` (CLI).
    node("Run now (manual)", "n8n-nodes-base.manualTrigger", 1, {}),
    codeNode("Sign overdue query", "sign-overdue-query.js"),
    signedPost("Fetch overdue loans"),
    codeNode("Split overdue loans", "split-overdue.js"),
    // No node-level retry here: with continue-on-error, n8n re-runs the
    // WHOLE node when the first output item has an error, which would
    // re-send every reminder. A failed send is written back as
    // reminder_failed and retried on the next run instead.
    email("Send reminder email", { onError: "continueRegularOutput", retryOnFail: false }),
    codeNode("Collect result", "collect-result.js", "runOnceForEachItem"),
    codeNode("Sign write-back", "sign-write-back.js"),
    signedPost("Write back results"),
    codeNode("Check write-back", "check-write-back.js"),
  ],
  link([
    ["Every day 08:00 UTC", "Sign overdue query"],
    ["Run now (manual)", "Sign overdue query"],
    ["Sign overdue query", "Fetch overdue loans"],
    ["Fetch overdue loans", "Split overdue loans"],
    ["Split overdue loans", "Send reminder email"],
    ["Send reminder email", "Collect result"],
    ["Collect result", "Sign write-back"],
    ["Sign write-back", "Write back results"],
    ["Write back results", "Check write-back"],
  ]),
);

// 3. Error workflow: any failed execution of 1 or 2 -> alert email
n = 0;
const errors = workflow(
  IDS.errors,
  "LendLoop - Error handler",
  [
    node("On workflow error", "n8n-nodes-base.errorTrigger", 1, {}),
    codeNode("Format alert", "format-alert.js"),
    email("Email ops", {}),
  ],
  link([
    ["On workflow error", "Format alert"],
    ["Format alert", "Email ops"],
  ]),
);
errors.nodes[2].parameters.toEmail = "={{ $env.LENDLOOP_OPS_EMAIL }}";
errors.settings = { ...settings, errorWorkflow: undefined, saveDataSuccessExecution: "all" };
delete errors.settings.errorWorkflow;

for (const [file, wf] of [
  ["loan-event-notifications.json", loanEvents],
  ["daily-overdue-reminders.json", overdue],
  ["error-handler.json", errors],
]) {
  writeFileSync(join(here, "workflows", file), JSON.stringify(wf, null, 2) + "\n");
}
console.log("wrote", Object.keys(IDS).length, "workflows");
