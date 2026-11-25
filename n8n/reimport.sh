#!/usr/bin/env bash
# Re-imports the workflow JSON after editing and re-publishes it.
set -euo pipefail
cd "$(dirname "$0")"
docker compose exec -T n8n n8n import:workflow --separate --input=/import/workflows
for id in LendLoopErrors01 LendLoopLoanEvt1 LendLoopOverdue1; do
  docker compose exec -T n8n n8n publish:workflow --id="$id"
done
docker compose restart n8n >/dev/null
for _ in $(seq 1 60); do curl -fsS http://127.0.0.1:5678/healthz/readiness >/dev/null 2>&1 && break; sleep 2; done
echo "Re-imported and published."
