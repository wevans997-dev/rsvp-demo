#!/usr/bin/env bash
# Smoke test: the page loads and the Worker can reach its database.
# Usage: scripts/smoke.sh https://rsvp-demo.wevans.dev demo
set -euo pipefail
base="${1:?base URL required}"
expect_env="${2:-}"

for attempt in 1 2 3 4 5 6; do
  if health="$(curl -fsS --max-time 10 "$base/api/health")"; then break; fi
  echo "health check attempt $attempt failed, retrying" >&2
  node -e 'setTimeout(()=>{}, 5000)'
  health=""
done
[ -n "$health" ] || { echo "FAIL: $base/api/health unreachable" >&2; exit 1; }
echo "health: $health"

node -e '
  const h = JSON.parse(process.argv[1]); const want = process.argv[2];
  if (h.ok !== true) throw new Error("health not ok");
  if (h.dateOptions < 1) throw new Error("database has no date options");
  if (want && h.env !== want) throw new Error(`expected env ${want}, got ${h.env}`);
' "$health" "$expect_env"

page="$(curl -fsS --max-time 10 "$base/")"
grep -q '<div id="root">' <<<"$page" || { echo "FAIL: splash page missing app root" >&2; exit 1; }
echo "OK: $base"
