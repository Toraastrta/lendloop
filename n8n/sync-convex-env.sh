#!/usr/bin/env bash
# Copies the shared secrets from n8n/.env into the Convex deployment
# without echoing them to the terminal.
set -euo pipefail
cd "$(dirname "$0")"
set -a; . ./.env; set +a
cd ..
npx convex env set CONVEX_TO_N8N_SECRET "$LENDLOOP_CONVEX_TO_N8N_SECRET" >/dev/null
npx convex env set N8N_TO_CONVEX_SECRET "$LENDLOOP_N8N_TO_CONVEX_SECRET" >/dev/null
npx convex env set N8N_LOAN_EVENTS_WEBHOOK_URL "http://localhost:5678/webhook/lendloop-loan-events" >/dev/null
echo "Convex env updated (CONVEX_TO_N8N_SECRET, N8N_TO_CONVEX_SECRET, N8N_LOAN_EVENTS_WEBHOOK_URL)."
