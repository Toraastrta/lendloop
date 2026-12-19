# LendLoop

A small neighborhood board for lending and borrowing tools: list a tool, request it for a date range, approve or decline requests, mark it returned. Two n8n workflows send notifications and daily overdue reminders, and talk to the backend over HMAC-signed HTTP in both directions.

**Stack:** Next.js 16 (App Router), Clerk (auth), Convex (database + server functions + HTTP endpoints), n8n 2.49 (self-hosted with Docker), Mailpit (local SMTP sink), TypeScript, Vitest + `convex-test`.

- [What was verified](#what-was-verified)
- [Architecture](#architecture)
- [Running it locally](#running-it-locally)
- [Environment variables](#environment-variables)
- [Roles and authorization](#roles-and-authorization)
- [Integration security](#integration-security)
- [Reliability: retries, idempotency, visible failures](#reliability-retries-idempotency-visible-failures)
- [Data minimization](#data-minimization)
- [Tests](#tests)
- [Beyond the brief: problems found by using it](#beyond-the-brief-problems-found-by-using-it)
- [What I would change for production](#what-i-would-change-for-production)

## What was verified

I want to be precise about what I actually ran.

| Area | How it was checked | Status |
| --- | --- | --- |
| Authorization in Convex functions | 11 `convex-test` tests (`convex/permissions.test.ts`) | Passing |
| HMAC signing/verification | 9 unit tests (`convex/lib/hmac.test.ts`), including a cross-check against Node's `createHmac` (the algorithm the n8n Code nodes use) | Passing |
| Duplicate prevention / idempotent write-back / retries / dead letter | 8 `convex-test` tests (`convex/idempotency.test.ts`) | Passing |
| Fixes from an independent code review | 6 regression tests (`convex/review-fixes.test.ts`), see [Code review follow-up](#code-review-follow-up) | Passing |
| Listing photos: metadata stripped and checked | 10 tests (`convex/photos.test.ts`). In the browser: a JPEG carrying GPS coordinates and an orientation tag was listed through the real form; the stored file has no EXIF/APP1 segment and no GPS data, and is rotated per the tag (400×300 → 300×400). The same file sent straight to the API, skipping the browser, was refused with `PHOTO_HAS_METADATA` and deleted | Passing / done manually |
| Search | 8 tests (`convex/search.test.ts`, one of them for the tool detail query), including that the public search can't match description text (it fails if the public query is pointed at descriptions). In the browser: a word only in a description finds the tool when signed in and nothing on the public page; a word in the name finds it on both | Passing / done manually |
| Problems found by using the app (beyond the brief) | 11 tests (`convex/beyond-brief.test.ts`) plus the browser and Mailpit checks in [Beyond the brief](#beyond-the-brief-problems-found-by-using-it) | Passing / done manually |
| Convex → n8n notification, end to end | Local Convex backend + n8n + Mailpit in Docker: a real loan request produced a signed webhook, n8n verified it and Mailpit received the email | Done manually |
| n8n rejects unsigned, tampered and stale webhooks; drops a replayed event | `curl`/Node requests against the running n8n: 401, 401, 401, and `{"skipped":true}` with no second email | Done manually |
| Daily overdue workflow, end to end | Ran the workflow (manual trigger via `n8n execute`): fetched overdue loans from Convex, emailed the borrower, wrote `reminder_sent` back; a second run sent nothing | Done manually |
| Failure paths | n8n stopped → Convex recorded the error and the scheduled retry delivered it once n8n was back. Mailpit stopped → reminder recorded as `reminder_failed`, execution marked failed, the email node ran exactly once (no re-send); next run sent it. Malformed signed payload → error workflow emailed ops | Done manually |
| `next build`, `tsc`, `eslint` | Run locally | Passing |
| The web UI with a real sign-in | Clerk development instance (Convex integration + `email`/`given_name` session claims), Google sign-in, local Convex, n8n and Mailpit. A second user was driven with `npx convex run --identity`. Checked in the browser: public page shows only name/category; sign-in creates a `user` row with first name and email from the token; listing a tool; category filter; requesting a tool; "My requests" hides the lender ("from a neighbor") until approval, then shows the first name live; "Incoming requests" approve / decline / mark returned; automation history lines ("Notification sent/failed"); approve/decline/request emails landing in Mailpit; a user without an email claim gets "Notification failed" instead of a false "sent"; Admin tab (after `users:setRole`) lists users, listings and loans, and toggling Trusted Lender shows the badge on that lender's tools without naming them | Done manually |
| Admin: delete a listing, retry a failed delivery | With n8n stopped, a request and a decline exhausted all 5 attempts and showed up under "Failed notifications"; after starting n8n, clicking Retry on each delivered both emails and the rows went to `sent`. Deleting a listing from the Admin tab removed it and declined its pending request. | Done manually |
| Schedule trigger firing on its own, and the error workflow for a *scheduled* run | A temporary copy of the daily workflow, identical except the trigger time (a few minutes ahead), was imported into n8n: it fired on its own, emailed the overdue borrower and wrote `reminder_sent` back. A second temporary copy with a broken fetch URL fired on its own and the error workflow emailed ops (`Mode: trigger`). The original workflow was then re-imported (08:00 UTC, verified by export) | Done manually |
| The committed workflow firing at exactly 08:00 UTC | Not observed (did not wait for 08:00). Its trigger rule was passed through n8n's own `toCronExpression` inside the container: `31 0 8 * * *` (daily 08:00:31; workflow timezone `UTC`), the same conversion the time-shifted copies went through before firing | **Not observed** (cron expression checked) |

## Architecture

```
 Browser (Next.js, client components)
   │  Clerk session token (aud "convex", Convex integration)
   ▼
 Convex ── queries/mutations check identity + role (only the public tool list is open)
   │
   │  loan requested / approved / declined / returned
   │  → row in `outbox` (same transaction) → scheduled action
   │  → POST signed webhook (retry w/ backoff, dead letter)
   ▼
 n8n "Loan event notifications"
   verify HMAC + timestamp → drop duplicate eventId → email (SMTP credential)

 n8n "Daily overdue reminders"  (08:00 UTC)
   signed POST /n8n/overdue-loans ──► Convex HTTP action
   email each borrower (continue on error)
   signed POST /n8n/reminder-results ──► Convex (idempotent write-back)

 n8n "Error handler"  ◄── errorWorkflow of both workflows → email ops
```

Code map:

| Path | What it is |
| --- | --- |
| `convex/schema.ts` | Tables: `users`, `tools`, `loans`, `automationEvents`, `outbox` |
| `convex/photos.ts`, `convex/lib/photo.ts`, `src/lib/photo-upload.ts` | Listing photos: browser re-encode, server metadata check, attach/replace/remove, orphan cleanup |
| `convex/lib/auth.ts` | `requireUser` / `requireAdmin`: the only place identity and role are resolved |
| `convex/tools.ts`, `convex/loans.ts`, `convex/users.ts` | Public and member queries, mutations with ownership checks, state machine for loans |
| `convex/notifications.ts`, `convex/crons.ts` | Outbox, signed delivery to n8n, retries, dead letter, admin retry, sweep for stuck deliveries |
| `convex/http.ts`, `convex/automation.ts` | Signed HTTP endpoints for n8n, overdue query, idempotent write-back |
| `convex/lib/hmac.ts` | Signing scheme shared by both directions |
| `convex/dev.ts` | Local-only helper to make a loan overdue (disabled unless `LENDLOOP_ALLOW_DEV_SEED=true`) |
| `src/app`, `src/components` | Public page and dashboard (Browse, My listings, My requests, Incoming requests, Admin) |
| `src/proxy.ts` | Clerk middleware (Next 16 renamed `middleware.ts` to `proxy.ts`) |
| `n8n/src/*.js` | Code-node source, reviewable as plain JS |
| `n8n/build-workflows.mjs` | Generates `n8n/workflows/*.json` from `n8n/src` |
| `n8n/workflows/*.json` | The exported workflows to import |
| `n8n/docker-compose.yml`, `n8n/setup.sh` | Local n8n + Mailpit |

## Running it locally

Prerequisites: Node 22+, Docker, a free Clerk account (for the sign-in part only).

```bash
npm install
```

### 1. Convex

```bash
npx convex dev
```

This asks you to log in or to run a local deployment. To run without any Convex account, use the local anonymous deployment (beta):

```bash
CONVEX_AGENT_MODE=anonymous npx convex dev
```

Use the local deployment for this setup. n8n runs in Docker on your machine: a cloud Convex deployment can't reach `http://localhost:5678`, and the n8n container reaches Convex at `host.docker.internal:3211`, which only exists for a local backend. (To use a cloud deployment instead, expose n8n through a tunnel, set `N8N_LOAN_EVENTS_WEBHOOK_URL` to the tunnel URL and `LENDLOOP_CONVEX_SITE_URL` to your `.convex.site` URL.)

It writes `NEXT_PUBLIC_CONVEX_URL` / `NEXT_PUBLIC_CONVEX_SITE_URL` to `.env.local` and keeps pushing functions while it runs. Leave it running.

### 2. Clerk

1. Create a Clerk application (development instance).
2. **API keys** page (https://dashboard.clerk.com/last-active?path=api-keys), *Quick Copy* section: copy the Publishable and Secret keys into `.env.local` as `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` and `CLERK_SECRET_KEY` (see `.env.example`).
3. Activate the **Convex integration** (https://dashboard.clerk.com/apps/setup/convex). This makes the session token carry `aud: "convex"`, which `ConvexProviderWithClerk` detects, and shows your Frontend API URL.
4. **Sessions** page (https://dashboard.clerk.com/~/sessions), *Claims*: add the two claims Convex uses for the user row. Without `email`, notifications for that user are recorded as failed.

```json
"email": "{{user.primary_email_address}}",
"given_name": "{{user.first_name}}"
```

5. Tell Convex which issuer to trust (the Frontend API URL):

```bash
npx convex env set CLERK_JWT_ISSUER_DOMAIN https://<your-instance>.clerk.accounts.dev
```

### 3. n8n + Mailpit

```bash
./n8n/setup.sh
./n8n/sync-convex-env.sh
```

`setup.sh` creates `n8n/.env` with fresh random secrets (once), starts n8n and Mailpit, imports the SMTP credential and the three workflows, and publishes them. `sync-convex-env.sh` copies the two shared secrets and the webhook URL into the Convex deployment without printing them.

- n8n: http://localhost:5678 (create the local owner account on first visit if you want to look at the workflows)
- Mailpit (all emails land here): http://localhost:8025

After editing anything in `n8n/src`, run `node n8n/build-workflows.mjs && ./n8n/reimport.sh`.

### 4. Web app

```bash
npm run dev
```

Open http://localhost:3000, sign in, list a tool, sign in as a second user in another browser and request it.

### 5. Make yourself admin

Admin is not grantable from the UI or by any client-callable function. After signing in once:

```bash
npx convex data users                      # find your tokenIdentifier
npx convex run users:setRole '{"tokenIdentifier":"<value>","role":"admin"}'
```

### 6. Try the overdue workflow without waiting a day

```bash
npx convex env set LENDLOOP_ALLOW_DEV_SEED true      # local deployments only
npx convex run dev:makeOverdue '{"loanId":"<an approved loan id>","daysOverdue":2}'
./n8n/run-overdue-now.sh
```

The reminder appears in Mailpit, and the loan shows "Reminder sent just now" in the dashboard. Running it again the same day sends nothing.

## Environment variables

| Where | Name | Purpose |
| --- | --- | --- |
| `.env.local` (Next.js) | `NEXT_PUBLIC_CONVEX_URL` | Convex client URL (written by `npx convex dev`) |
| | `NEXT_PUBLIC_CONVEX_SITE_URL` | Convex HTTP actions URL (also written by `npx convex dev`; the app doesn't read it, it's the value n8n needs) |
| | `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY` | Clerk keys |
| | `NEXT_PUBLIC_CLERK_KEYLESS_DISABLED=1` | Stops Clerk from generating throw-away "keyless" keys when keys are missing |
| Convex deployment (`npx convex env set`) | `CLERK_JWT_ISSUER_DOMAIN` | Issuer Convex trusts for Clerk JWTs |
| | `CONVEX_TO_N8N_SECRET` | Signs webhooks sent to n8n |
| | `N8N_TO_CONVEX_SECRET` | Verifies requests from n8n |
| | `N8N_LOAN_EVENTS_WEBHOOK_URL` | n8n production webhook URL |
| | `LENDLOOP_ALLOW_DEV_SEED` | `true` enables `dev:makeOverdue` (never set in production) |
| `n8n/.env` (Docker) | `N8N_ENCRYPTION_KEY` | Encrypts n8n's stored credentials |
| | `LENDLOOP_CONVEX_TO_N8N_SECRET`, `LENDLOOP_N8N_TO_CONVEX_SECRET` | Same values as the two Convex secrets |
| | `LENDLOOP_CONVEX_SITE_URL` | Convex HTTP actions URL as seen from the container (`http://host.docker.internal:3211` locally) |
| | `LENDLOOP_APP_URL`, `LENDLOOP_OPS_EMAIL` | Link in emails; where failure alerts go |

`.env*` files are git-ignored except the two `.env.example` files, which contain no secrets (only local defaults such as URLs).

## Roles and authorization

All checks run inside Convex functions (`convex/lib/auth.ts`). The UI hides buttons, but that is a convenience, not the boundary; the tests call the functions directly as other users.

| Action | Who |
| --- | --- |
| See tool names and categories | Anyone, signed out included (`tools.listPublic`) |
| See condition, description, Trusted Lender badge; request a loan | Signed-in users (`tools.listForMembers`, `loans.request`); not your own tool |
| Edit a listing | Its owner only |
| Delete a listing | Its owner, or an admin |
| Withdraw a pending request | Its borrower only |
| Approve / decline / mark returned | The lender (tool owner) only. Admins cannot act on other people's loans; that was a deliberate choice, since the brief only gives admins delete, view-all and Trusted Lender |
| See a loan | Its borrower and lender; admins see all (`loans.adminListAll`) |
| Mark a user Trusted Lender, see failed notifications, retry them | Admin |
| Become admin | Nobody, from a client. Only `users:setRole`, an internal function you run with deploy access |

Other server-side rules: name/email for a user row come from the verified JWT, never from arguments (first name only); new users are always `user`; loan status follows a fixed state machine (`pending → approved|rejected|cancelled`, `approved → returned`); date ranges are validated; overlapping approved loans are refused, and a loan past its end date that hasn't been marked returned keeps the tool busy until it is (the tool shows *On loan* and new requests or approvals for it are refused); and approving a request declines the other pending requests for overlapping dates (with a reason, so those borrowers aren't left waiting); a request whose start date has passed can only be declined; deleting a listing declines its pending requests and approved loans that haven't started (an in-progress loan stays, since the borrower still has the tool).

## Integration security

**Signing scheme (both directions)** — `convex/lib/hmac.ts`, mirrored in `n8n/src/verify-loan-event.js` and `n8n/src/sign-*.js`:

```
X-LendLoop-Timestamp: <unix seconds>
X-LendLoop-Signature: v1=hex(HMAC-SHA256(secret, "v1:<purpose>:<timestamp>:<raw body>"))
```

- **Raw body.** The signature covers the exact bytes. n8n's webhook keeps the raw body (`rawBody: true`) and verifies that, not a re-serialized object.
- **Replay window.** The timestamp is signed and must be within 5 minutes of the receiver's clock. On top of that, n8n drops an `eventId` it has already handled (kept 24 h), and Convex write-backs are idempotent, so a replay inside the window does no harm.
- **Purpose binding.** `purpose` (`loan-event`, `overdue-query`, `reminder-results`) is part of the signed string, so a captured request for one endpoint can't be replayed against another.
- **Constant-time comparison.** Convex uses `crypto.subtle.verify` (constant-time by design); n8n uses `crypto.timingSafeEqual`. Signatures are never compared with `===`.
- **Fail closed.** A missing secret rejects everything (Convex returns 503, n8n 401) instead of skipping the check.
- **One secret per direction.** This separates the two trust paths and allows rotating them independently. It is limited isolation in this setup: both secrets live in both environments, so a compromise of either host exposes both.
- **Small surface.** Convex HTTP endpoints are POST-only, cap the body at 256 KB, validate the shape, and return a bare `unauthorized` (the reason is only logged).

**Where secrets live.** Convex: deployment environment variables. n8n: container environment (`n8n/.env`, git-ignored, created with `openssl rand`) and n8n's encrypted credential store for SMTP. The exported workflow JSON contains neither: Code nodes read `$env`, the email nodes reference the credential by id and name. The committed workflow JSON, a fresh `n8n export:workflow --all` from the running instance, and the CLI output of two workflow runs were searched for the secret values: no matches.

Trade-off: Code nodes reading `$env` needs `N8N_BLOCK_ENV_ACCESS_IN_NODE=false`, which means anyone who can edit workflows on this n8n instance can read those variables. That is acceptable for a single-tenant automation instance; for production see below.

## Reliability: retries, idempotency, visible failures

**Convex → n8n.** A loan change and its `outbox` row are written in the same mutation, and the delivery action is scheduled only if that mutation commits, so there is no "saved but never notified" gap. Delivery retries with exponential backoff (30 s, 1, 2, 4 min; 5 attempts; 60 s request timeout, since n8n answers only after the email is handed to SMTP). Convex runs scheduled actions at most once, so a cron sweep re-queues any row still `pending` 15 minutes after its last update (an action that died before reporting). A recipient with no email on file is recorded as `notification_failed` instead of being sent. After the last attempt the row becomes `failed`, a `notification_failed` event appears in the loan's history, and admins see it under *Admin → Failed notifications* with a Retry button. Delivery is at-least-once; n8n deduplicates on `eventId` (`<loanId>:<type>`, unique because status only moves forward), and records the id only after the email was accepted, so a failed send is retried rather than lost.

**n8n → Convex.** Both HTTP Request nodes make up to 3 attempts, 5 s apart. The overdue query only returns loans without a `reminder_sent` event for today, and the write-back stores each result under `reminder:<loanId>:<runDate>`, checked before insert. So re-running the workflow afterwards, or retrying the write-back after a timeout, creates no duplicate reminder emails and no duplicate history rows (`{recorded:0, duplicates:1}` on a retry). A failed send is written as `reminder_failed`, which does *not* suppress the next attempt.

**Nothing fails silently.** The notification email node retries once (2 s). The reminder email node has *no* node-level retry on purpose: it continues on error so one bad address doesn't block the others, and n8n 2.49 re-runs the whole node (all items) when the first output item carries an error, which would re-send every reminder. A failed reminder is written back as `reminder_failed` and retried on the next run; the execution is then marked failed. Both workflows point to *LendLoop - Error handler*, which emails `LENDLOOP_OPS_EMAIL` with workflow, node, error and execution link, and no payload data.

Remaining gaps, stated honestly:
- If a reminder is sent but every write-back retry fails, the next run sends it again (at-least-once; the error workflow alerts).
- Two overlapping runs of the daily workflow (e.g. a manual run during the 08:00 run) both fetch the same list before either writes back, so reminders can go out twice. Sequential re-runs are safe.
- n8n's duplicate-event check lives in workflow static data, which is a read-then-write per execution: two concurrent executions for the same event can both send, and concurrent executions can overwrite each other's entries. Convex only re-sends after a failed or timed-out attempt, so this needs slow SMTP plus a retry to happen.
- The overdue query looks at the 500 oldest overdue loans; borrowers without an email are counted (`skippedNoEmail`) but the workflow doesn't alert on that count yet.

**Automation history (bonus).** Each loan in *My requests*, *Incoming requests* and *Admin* shows its latest automation event, e.g. "Reminder sent 2 days ago" or "Notification sent 5 minutes ago".

## Data minimization

- **Public page:** tool name and category only. No owner, description or availability. A test asserts the exact keys returned.
- **Tool details and booked dates:** clicking a card in *Browse* opens `tools.detail` (members only): description, photo, Trusted Lender badge and the dates already booked, so a borrower can pick free days in a single range calendar (`react-day-picker`; past days, booked days and ranges over 60 nights are disabled, matching the server rules). Booked dates are date ranges only: who borrows is not returned, and neither is the owner. A test checks no names, ids or emails are in the response.
- **Search:** Convex full-text search, server-side. The public search index covers names only: if it covered descriptions, a signed-out visitor could learn what descriptions say by trying words and watching which tools come back. Members search `searchText` (name + description), kept in sync by `create`/`update`; listings created before search existed are filled by `npx convex run tools:backfillSearchText` (idempotent).
- **Signed-in catalog:** adds condition, description, photo and a Trusted Lender badge, but still not who owns the tool. The other party's first name only appears once you are part of a loan.
- **Users table:** first name and email from Clerk, role, Trusted Lender flag. No phone, address or full profile. Email is never returned to other users; it is only read server-side to address emails.
- **Webhook payload to n8n:** event id and type, tool name, dates, status, and *only the recipient* (role, first name, email). The other party's identity, user ids and the tool description are not sent; a test checks the borrower's email is absent from a lender notification.
- **Overdue endpoint:** loan id, tool name, end date, days overdue, borrower first name and email. Nothing else. A captured signed request could be replayed within the 5-minute window to read this list again; production should add a nonce (see below).
- **n8n execution data:** successful executions are not stored (`saveDataSuccessExecution: none`) because they contain email addresses; failed ones are kept for debugging. Alert emails contain no payload, and email-like strings in the error message are redacted (SMTP errors often quote the recipient).
- **Who owns a tool:** a borrower sees the lender's name only once the request is approved, so filing requests can't be used to de-anonymize listings.
- **Photos:** a phone photo's EXIF usually holds the GPS position of where it was taken, which for a tool is often the owner's home; that would undo the "owner stays anonymous" rule. The browser re-encodes every photo to JPEG through a canvas (max 1200 px), which carries no EXIF, after applying the orientation tag to the pixels. The server does not trust that: `setPhoto` reads the stored bytes and refuses anything that is not a JPEG under 1 MB or that still has EXIF/XMP (APP1) or IPTC (APP13) segments, deleting the upload. Photos are shown to signed-in members only (the public page stays name + category). A file already attached to a listing is never deleted by `setPhoto`, so passing someone else's photo id can't be used to remove it. Replaced and removed photos and deleted listings delete their files; uploads never attached are deleted after an hour by a cron.
- **History:** the loan keeps a snapshot of the tool name so history survives a deleted listing, without keeping the listing.

## Tests

```bash
npm test          # 63 tests, Vitest + convex-test (edge-runtime)
npm run typecheck
npm run lint
```

- `convex/permissions.test.ts`: anonymous writes rejected; public fields; owner-only edit/delete; lender-only approve/decline/return (borrower, stranger and admin all refused); state machine; can't borrow your own tool; loan visibility; admin-only functions; `store()` can't escalate; admin powers.
- `convex/lib/hmac.test.ts`: valid; tampered body; wrong secret; other purpose; stale/future timestamps at the boundary; timestamp edited after signing; missing secret; malformed headers; same output as Node `createHmac`.
- `convex/idempotency.test.ts`: duplicate pending request; overlapping approvals; write-back retried through the real signed HTTP endpoint (one row); reminded loans not re-listed, failed ones re-listed; unsigned / stale / wrong-purpose requests rejected and write nothing; 503 when the secret is unset; outbound payload is signed and minimal and recorded once; retry → dead letter → admin retry.

- `convex/review-fixes.test.ts`: expired request can't be approved; deleting a listing cancels future approved loans; no-email recipient recorded as failed, nothing sent; stuck outbox row re-queued; lender name hidden until approval; first name only.
- `convex/beyond-brief.test.ts`: borrower withdraws a pending request (lender notified, borrower can request again); only the borrower, only while pending; approving declines overlapping pending requests with reason `dates_taken`; a deleted listing's decline carries `listing_removed`, a lender's own decline carries no reason; `users.me` exposes `hasEmail`, never the address; `loans.detail` is visible to borrower, lender and admin only, hides the lender until approval, returns no emails or error text, and labels each notification from its key; an overdue loan that wasn't returned keeps the tool *On loan* and blocks new requests and approvals until it is marked returned.

I also checked the tests can fail: removing the lender check in `loans.approve` makes the authorization test fail, and removing the overlapping-request decline makes its test fail.

## Beyond the brief: problems found by using it

Driving the app end to end (two users, real emails in Mailpit) turned up problems the brief's checklist doesn't mention. I fixed the ones that hurt real use:

| Problem (how it showed up) | Fix | Checked |
| --- | --- | --- |
| A borrower could not withdraw a pending request. With "one pending request per tool", a typo in the dates left them stuck until the lender acted (I hit `ALREADY_REQUESTED` myself while testing) | `loans.cancel` (borrower only, pending only), new `cancelled` status, *Cancel request* button, lender gets a "request withdrawn" email | Test; in the browser: cancel → `cancelled`, re-request accepted, lender email in Mailpit |
| Approving one request left overlapping pending requests "pending" forever: they could never be approved, and their borrowers were never told | Approving declines overlapping pending requests with reason `dates_taken` | Test (fails without the fix); in the browser: approving Bob declined Alice's overlapping request, Alice got "lent to someone else for overlapping dates" |
| When a listing was deleted, the borrower's email just said "declined" | The decline carries `reason: "listing_removed"`; the email says the listing was removed and the booking is cancelled | Test; email checked in Mailpit |
| A user without an email address got "Notification failed" in the history but was never told why | Dashboard banner: no email, so no notifications; how to add one. `users.me` returns `hasEmail`, not the address | Test only (my test account has an email) |
| *My listings* only offered Delete: the `tools.update` mutation existed but had no form, so fixing a typo meant deleting the listing (and declining its requests) | *Edit* opens the listing form pre-filled; photo can be changed or removed there. Existing requests keep the tool name they were made under, so a borrower always sees what they asked for | Test (owner edits, input validated, loan name unchanged; the stranger case was already covered); in the browser: edited the condition and the list updated |
| A loan past its end date that was never marked returned stopped counting: the tool looked free, another neighbor could request it for today and the lender could approve it, giving two approved loans for one tool (found in code review). The tool list also showed no availability | An approved loan keeps the tool busy until it is marked returned; *Browse* shows *Available* / *On loan* on each card, and the detail dialog says "On loan until returned" | Tests (both fail without the fix) |
| Nothing stopped a double click on Approve/Decline from sending the mutation twice; the second would fail with "That action isn't available" (found by reading the code, not observed) | Buttons are disabled while an action is in flight | Code review and type check; not observed visually (the mutation is too fast to catch) |

**Loan detail dialog.** Clicking a loan in *My requests*, *Incoming requests* or *Admin* opens a dialog (native `<dialog>`: Esc and backdrop close it, focus moves in and back) with dates, length and where today falls ("starts in 25 days", "overdue by 2 days"), both parties as far as the viewer may see them, the tool's category, condition and description (or "listing removed"), the full automation history with what each notification was and who it went to, and the same action buttons. The data comes from a separate `loans.detail` query fetched only while the dialog is open, with the same visibility rules as the lists. Automation error text is not returned, since SMTP errors can quote addresses. Building it surfaced two more issues, both fixed: the history showed identical "Notification sent" lines with no way to tell them apart, and a request starting today was labelled "start date has passed". Checked with tests and in the browser.

The decline reason is an optional field in the webhook payload (no personal data). Older n8n templates ignore it and send the generic text, so the change is backward compatible.

## What I would change for production

- **Secrets:** move n8n secrets out of container env into n8n's external secrets (Vault / AWS Secrets Manager) or a dedicated credential type, and turn `N8N_BLOCK_ENV_ACCESS_IN_NODE` back on. Rotate secrets with a short overlap window (accept two keys during rotation).
- **n8n hosting:** Postgres instead of SQLite, queue mode with workers, TLS in front, SSO, external task runners; restrict the webhook path (IP allowlist or a private network between Convex and n8n).
- **Replay:** add a nonce (stored with a TTL) to n8n → Convex requests, and keep seen event ids in a shared store with an atomic insert (Redis `SET NX` / a unique DB key) instead of workflow static data.
- **Concurrency of the daily run:** take a lease in Convex (`claim` the run date) so overlapping runs can't both send.
- **Email:** a real provider (SES/Postmark) with bounce handling, an unsubscribe/preferences setting, and a sending identity with SPF/DKIM.
- **Reminders:** paginate the overdue query instead of `take(500)`, and send the write-back per loan right after each email to shrink the at-least-once window.
- **Auth:** set the admin role from Clerk organization roles or a signed claim with an audit trail, rather than a CLI command; add rate limits on request creation.
- **Observability:** structured logs from Convex and n8n into one place (e.g. Datadog/Sentry), an alert on the count of `failed` outbox rows, and a dashboard of reminder outcomes.
- **Photos:** Convex storage URLs are unguessable but not access-checked, so a leaked URL works for anyone; serve photos through an auth-checked HTTP action or short-lived signed URLs. Re-encode on the server (e.g. `sharp` in a Node action) instead of only refusing, so non-browser clients can upload too; add content moderation and a per-user upload rate limit.
- **Retention:** expire `automationEvents` and `outbox` rows after a set period; define what is deleted when a user deletes their account (Clerk webhook → Convex).
- **UI:** server-rendered public page with caching, pagination, dates in the user's time zone (everything is UTC today, so "today" is off by a day in the evening west of UTC), and expiring pending requests whose start date has passed (today the lender declines or the borrower withdraws them).

## Code review follow-up

After building, I had the code reviewed by a reviewer with no prior context (an AI reviewer, see the note on tooling). I checked each finding against the code (and, for the n8n retry behavior, against the n8n 2.49.5 engine source) before acting on it.

Fixed: approving a request after its dates had passed; no-email notifications shown as "sent"; outbox rows that could stay `pending` forever; webhook timeout shorter than n8n's handling time; reminder node retry that would re-send every reminder; write-back body cap too small for 500 results; deleted listings leaving future approved loans active; dashboard stuck on "Loading…" if account setup failed; lender identity visible on pending requests; full name stored when `given_name` is absent; email addresses in alert messages; byte-accurate body size check.

Documented instead of fixed (see "Remaining gaps" and "What I would change for production"): replay of the overdue query within the window, overlapping daily runs, static-data dedup races, the 500-loan cap, `skippedNoEmail` not alerted, limited isolation of the two secrets, UTC dates in the UI.

A second review covered the UI work (dialogs, photos, search, filters, admin tabs, range calendar). Fixed:

- Deleting a listing while someone had its Browse dialog open crashed the whole dashboard (`tools.detail` threw `NOT_FOUND`). It now returns `null` and the dialog says the listing is gone; reproduced before and after in the browser. A dashboard `error.tsx` now catches any other query that throws, instead of a blank page.
- An error from Approve / Decline / Cancel pressed inside a loan dialog was shown only on the list behind the modal. The dialog now shows it too, and only in the dialog of the loan that failed. Checked in the browser by approving a request whose dates overlapped an approved loan (`DATES_UNAVAILABLE`).
- With a status filter on, acting in a dialog made the loan leave the filter, which unmounted the row and its open dialog. The open loan now stays listed until its dialog is closed.
- Selecting text in a form field and releasing the mouse over the backdrop closed the dialog and lost what was typed. Only a press that starts and ends on the backdrop closes it now.
- The orphaned-photo cron looked at the oldest 200 files only, so once more than 200 attached photos were older than an orphan, it never reached it. It now pages through storage, each page scheduling the next.
- Admin *Listings* used the public query (name and category, 200 rows). It now has its own admin-only query that also names the owner.

Checked and found fine: the calendar and the server agree on "today" (UTC), the 60-night limit, inclusive end dates and overlap; an 80-character, 26-word search returns results instead of an error. Left as is: list caps (`take(200/500)`, search results capped at 50) are the same pagination item as above, and an admin who borrows sees the borrower's view of their own loan in the dialog (stricter than the admin list, nothing leaks).

## Note on tooling

Built with an LLM coding assistant (allowed by the brief). Everything listed as passing or done in "What was verified" was actually run during development; the item marked "Not observed" was not, beyond what its row says.
