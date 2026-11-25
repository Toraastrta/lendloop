#!/usr/bin/env bash
# Runs the daily overdue workflow once, now (instead of waiting for 08:00 UTC).
set -euo pipefail
cd "$(dirname "$0")"
# A second task-broker port avoids clashing with the running n8n process.
docker compose exec -T -e N8N_RUNNERS_BROKER_PORT=5690 n8n n8n execute --id=LendLoopOverdue1 2>&1 | grep -v "license SDK"
