#!/usr/bin/env bash
# Local setup: generates secrets (once), starts n8n + Mailpit, imports the
# SMTP credential and the three workflows, publishes them, and prints the
# matching Convex env commands. Safe to re-run.
set -euo pipefail
cd "$(dirname "$0")"

if [ ! -f .env ]; then
  umask 077
  cp .env.example .env
  rand() { openssl rand -hex 32; }
  sed -i.bak \
    -e "s|^N8N_ENCRYPTION_KEY=.*|N8N_ENCRYPTION_KEY=$(rand)|" \
    -e "s|^LENDLOOP_CONVEX_TO_N8N_SECRET=.*|LENDLOOP_CONVEX_TO_N8N_SECRET=$(rand)|" \
    -e "s|^LENDLOOP_N8N_TO_CONVEX_SECRET=.*|LENDLOOP_N8N_TO_CONVEX_SECRET=$(rand)|" \
    .env && rm -f .env.bak
  echo "Created n8n/.env with fresh random secrets."
fi

docker compose up -d
echo "Waiting for n8n..."
for _ in $(seq 1 60); do
  curl -fsS http://127.0.0.1:5678/healthz/readiness >/dev/null 2>&1 && break
  sleep 2
done

docker compose exec -T n8n n8n import:credentials --input=/import/credentials/smtp.json
docker compose exec -T n8n n8n import:workflow --separate --input=/import/workflows
for id in LendLoopErrors01 LendLoopLoanEvt1 LendLoopOverdue1; do
  docker compose exec -T n8n n8n publish:workflow --id="$id"
done
# Published workflows are picked up on start.
docker compose restart n8n >/dev/null

set -a; . ./.env; set +a
cat <<MSG

n8n:     http://localhost:5678
Mailpit: http://localhost:8025

Now give Convex the matching values (run from the repo root):
  npx convex env set CONVEX_TO_N8N_SECRET <value of LENDLOOP_CONVEX_TO_N8N_SECRET in n8n/.env>
  npx convex env set N8N_TO_CONVEX_SECRET <value of LENDLOOP_N8N_TO_CONVEX_SECRET in n8n/.env>
  npx convex env set N8N_LOAN_EVENTS_WEBHOOK_URL http://localhost:5678/webhook/lendloop-loan-events
(or run ./sync-convex-env.sh, which does this without printing the secrets)
MSG
