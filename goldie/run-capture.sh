#!/bin/bash
# Runs goldie/maestro.ts with a bounded local Convex backend that always stops on exit.
# Usage: ./goldie/run-capture.sh --device iphone-6.9 --locale es-MX,fr-FR --no-preview
set -euo pipefail
cd "$(dirname "$0")/.."
set -m

pnpm convex:local > /tmp/goldie-convex.log 2>&1 &
CONVEX_PID=$!
cleanup() {
  kill -TERM -- -$CONVEX_PID 2>/dev/null || true
  sleep 2
  kill -KILL -- -$CONVEX_PID 2>/dev/null || true
}
trap cleanup EXIT

for i in $(seq 90); do
  if curl -sf http://127.0.0.1:3210/version >/dev/null && grep -qiE "functions ready|ready" /tmp/goldie-convex.log; then
    break
  fi
  sleep 1
done

bun goldie/maestro.ts "$@"
