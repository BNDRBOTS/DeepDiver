#!/usr/bin/env bash
#
# Full verification run. Every step prints its real command output and the
# script exits non-zero on the first failure. Results are also written to
# artifacts/verify-report.txt.
#
# Usage: bash scripts/verify.sh
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
mkdir -p artifacts
REPORT="artifacts/verify-report.txt"
: > "$REPORT"

step() {
  local name="$1"; shift
  echo ""
  echo "════════════════════════════════════════════════════════════════"
  echo "▶ $name"
  echo "  \$ $*"
  echo "════════════════════════════════════════════════════════════════"
  echo "" >> "$REPORT"
  echo "=== $name ===" >> "$REPORT"
  echo "\$ $*" >> "$REPORT"
  set +e
  "$@" 2>&1 | tee -a "$REPORT"
  local code="${PIPESTATUS[0]}"
  set -e
  echo "exit=$code" | tee -a "$REPORT"
  if [ "$code" -ne 0 ]; then
    echo ""
    echo "✗ FAILED: $name (exit $code)"
    exit "$code"
  fi
  echo "✓ ok: $name (exit $code)"
}

# ── environment (exports must happen in this shell, not a pipeline) ──────────
if [ -z "${CHROMIUM_PATH:-}" ] && [ -x /tmp/cbin/chromium ]; then
  export CHROMIUM_PATH="/tmp/cbin/chromium"
  export LD_LIBRARY_PATH="${LD_LIBRARY_PATH:-/tmp/al2023x/lib:/tmp/swift}"
  export FONTCONFIG_PATH="${FONTCONFIG_PATH:-/tmp/fonts}"
  export HOME="${HOME:-/tmp}"
fi
if [ -n "${CHROMIUM_PATH:-}" ] && [ -x "${CHROMIUM_PATH}" ]; then
  CHROMIUM_NOTE="$CHROMIUM_PATH ($($CHROMIUM_PATH --version 2>/dev/null || echo unknown))"
else
  CHROMIUM_NOTE="not found — browser suite will skip unless CHROMIUM_PATH is set"
fi

{
  echo "DeepDiver verification report"
  echo "date: $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "node: $(node --version)"
  echo "npm: $(npm --version)"
  echo "commit: $(git rev-parse HEAD 2>/dev/null || echo 'no-git')"
  echo "branch: $(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo 'no-git')"
  echo "chromium: $CHROMIUM_NOTE"
} | tee -a "$REPORT"

# ── 1. typecheck + lint ──────────────────────────────────────────────────────
step "TypeScript typecheck" npx tsc --noEmit

# ── 1b. lint ─────────────────────────────────────────────────────────────────
step "ESLint" npm run lint

# ── 2. brand assets ──────────────────────────────────────────────────────────
step "Regenerate raster assets" node scripts/generate-assets.mjs

# ── 3. production build ──────────────────────────────────────────────────────
step "Production build (client + server)" npm run build

# ── 4. server test suite (all non-browser tests) ─────────────────────────────
step "Server test suite" npx vitest run --exclude tests/browser.e2e.test.ts

# ── 5. browser E2E (real Chromium) ───────────────────────────────────────────
if [ -n "${CHROMIUM_PATH:-}" ] && [ -x "${CHROMIUM_PATH}" ]; then
  echo "browser: running with CHROMIUM_PATH=${CHROMIUM_PATH}" | tee -a "$REPORT"
  step "Browser E2E (real Chromium, mobile/tablet/desktop)" npx vitest run tests/browser.e2e.test.ts
else
  echo ""
  echo "⚠ CHROMIUM_PATH not set or not executable — skipping the browser E2E suite." | tee -a "$REPORT"
fi

# ── 6. production boot smoke test ────────────────────────────────────────────
step "Production boot smoke test" bash -c '
  set -e
  PORT=$((20000 + RANDOM % 10000))
  DATA_DIR="$(mktemp -d)"
  NODE_ENV=production PORT=$PORT APP_URL=http://127.0.0.1:$PORT SESSION_SECRET=$(node -e "console.log(require(\"crypto\").randomBytes(32).toString(\"hex\"))") DATA_DIR=$DATA_DIR node dist/index.js > artifacts/boot.log 2>&1 &
  SERVER_PID=$!
  trap "kill $SERVER_PID 2>/dev/null || true" EXIT
  for i in $(seq 1 60); do
    if curl -fsS "http://127.0.0.1:$PORT/api/health" > /tmp/dd-health.json 2>/dev/null; then break; fi
    sleep 0.5
  done
  echo "health: $(cat /tmp/dd-health.json)"
  curl -fsS -D - -o /dev/null "http://127.0.0.1:$PORT/" | grep -iE "^(HTTP/|content-security-policy|x-frame-options|x-content-type-options|cache-control)" || true
  curl -fsS "http://127.0.0.1:$PORT/" | grep -q "application/ld+json"
  curl -fsS "http://127.0.0.1:$PORT/sitemap.xml" | head -5
  kill $SERVER_PID
'

echo ""
echo "════════════════════════════════════════════════════════════════"
echo "ALL CHECKS PASSED — report at $REPORT"
echo "════════════════════════════════════════════════════════════════"
