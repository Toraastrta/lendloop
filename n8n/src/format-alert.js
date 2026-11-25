// Alert content only: workflow, node and error message. No payload data,
// so no personal data is copied into the alert email.
const e = $input.first().json;
const wf = (e.workflow && e.workflow.name) || 'unknown workflow';
const ex = e.execution || {};
const rawMsg = (ex.error && ex.error.message) || (e.trigger && e.trigger.error && e.trigger.error.message) || 'unknown error';
// SMTP errors often quote the recipient address; redact anything email-like.
const msg = String(rawMsg).replace(/[^\s<>@"']+@[^\s<>@"']+/g, '[redacted email]').slice(0, 500);
return [{
  json: {
    subject: `[LendLoop automation] ${wf} failed`,
    text: `Workflow: ${wf}\nFailed node: ${ex.lastNodeExecuted || 'n/a'}\nError: ${msg}\nExecution: ${ex.url || ex.id || 'n/a'}\nMode: ${ex.mode || 'n/a'}`,
  },
}];
