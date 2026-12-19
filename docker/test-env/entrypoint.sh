#!/usr/bin/env bash
set -euo pipefail

if [[ -n "${OPENCODE_API_KEY:-}" ]]; then
  mkdir -p /root/.local/share/opencode
  if [[ ! -f /root/.local/share/opencode/auth.json ]]; then
    printf '{"opencode":{"type":"api","key":"%s"}}\n' "$OPENCODE_API_KEY" > /root/.local/share/opencode/auth.json
    chmod 600 /root/.local/share/opencode/auth.json
  fi
fi

if [[ ! -d /app/plugin/node_modules/@zenmux ]]; then
  (cd /app/plugin && npm ci --omit=dev >/dev/null 2>&1) || true
fi

MODE="${1:-shell}"
shift || true
case "$MODE" in
  shell) exec bash "$@" ;;
  test)  cd /app/plugin && exec npm test "$@" ;;
  sim)   cd /app && exec node sim/run.js --all "$@" ;;
  serve) exec opencode serve --hostname 0.0.0.0 --port "${OPENCODE_PORT:-4096}" "$@" ;;
  run)   exec opencode run "$@" ;;
  *)     exec "$MODE" "$@" ;;
esac
