#!/usr/bin/env bash
# v1.5 DoD: bring the stack up and run the live checks. Backend publishes
# on 127.0.0.1:5173 (the consolidated app's host port).
set -euo pipefail
cd "$(dirname "$0")/../.."
docker compose up --build -d
for i in $(seq 1 60); do
  curl -fsS http://127.0.0.1:5173/api/healthz >/dev/null 2>&1 && break
  [ "$i" = 60 ] && { echo "backend never became healthy" >&2; exit 1; }
  sleep 2
done
cd backend
uv run python ../deploy/scripts/dod_v15_checks.py
