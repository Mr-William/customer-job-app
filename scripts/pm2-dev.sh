#!/usr/bin/env bash
# PM2 entry point for the DEV app (jobtracker-dev).
#
# Why this exists:
#   `pm2 start npm -- run dev` does not forward signals down the chain
#   npm -> sh -> next -> next-server. On `pm2 restart` PM2 kills only the
#   npm process; the real `next-server` child survives as an orphan, keeps
#   holding the port AND the per-directory dev lock, and every new instance
#   then dies with "Another next dev server is already running" — PM2 ends
#   up in an `errored` restart loop while the orphan silently keeps serving
#   OLD code (which also makes logins bounce: cookie signed by one process
#   generation, verified by another).
#
# This script:
#   1. Cleans up a stale orphan from a previous run/crash — but only when
#      that process's working directory is THIS project, so it can never
#      touch the production app or anything else.
#   2. execs the Next binary directly, so PM2's signal reaches the process
#      that owns the child and shuts the whole tree down cleanly.
#
# Usage (from the project root, port is required):
#   pm2 start scripts/pm2-dev.sh --name jobtracker-dev -- 3001
#   pm2 restart jobtracker-dev --update-env     # after editing .env

set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PORT="${1:-${PORT:-}}"
if [ -z "$PORT" ]; then
  echo "usage: pm2-dev.sh <port>   (e.g. pm2-dev.sh 3001)" >&2
  exit 1
fi
if [ "$PORT" = "3000" ]; then
  echo "pm2-dev: refusing port 3000 — that is the production app (jobtracker)." >&2
  exit 1
fi
cd "$PROJECT_DIR"

# ── Clean up a stale dev server (crash or SIGKILL orphan) on our port ────────
busy_pid="$(ss -ltnpH "sport = :$PORT" 2>/dev/null | sed -n 's/.*pid=\([0-9]*\).*/\1/p' | head -n1 || true)"
if [ -n "$busy_pid" ]; then
  owner_cwd="$(readlink "/proc/$busy_pid/cwd" 2>/dev/null || true)"
  owner_cmd="$(tr '\0' ' ' < "/proc/$busy_pid/cmdline" 2>/dev/null || true)"
  if [ "$owner_cwd" = "$PROJECT_DIR" ]; then
    echo "pm2-dev: killing stale dev server pid $busy_pid (leftover on port $PORT): $owner_cmd"
    kill "$busy_pid" 2>/dev/null || true
    for _ in 1 2 3 4 5 6 7 8 9 10; do
      kill -0 "$busy_pid" 2>/dev/null || break
      sleep 1
    done
    kill -9 "$busy_pid" 2>/dev/null || true
    sleep 1
  else
    echo "pm2-dev: port $PORT is held by pid $busy_pid (cwd=${owner_cwd:-?}, cmd=${owner_cmd:-?})" >&2
    echo "pm2-dev: refusing to start — that process does not belong to this project." >&2
    exit 1
  fi
fi

echo "pm2-dev: starting 'next dev' on port $PORT (cwd=$PROJECT_DIR)"
exec ./node_modules/.bin/next dev -p "$PORT"
