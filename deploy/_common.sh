#!/usr/bin/env bash
# Shared helpers for portal deploy scripts.
# shellcheck disable=SC2034

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

ENV_NAME="${1:-}"
APP_NAME="${2:-}"
PORT="${3:-}"

if [[ -z "$ENV_NAME" || -z "$APP_NAME" || -z "$PORT" ]]; then
  echo "Usage: source deploy/_common.sh <uat|prod> <pm2-app-name> <port>"
  exit 1
fi

ENV_FILE=".env.${ENV_NAME}"
EXAMPLE_FILE=".env.${ENV_NAME}.example"

print_deploy_context() {
  local branch commit
  branch="$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo unknown)"
  commit="$(git rev-parse --short HEAD 2>/dev/null || echo unknown)"

  echo "Repo:    ${ROOT_DIR}"
  echo "Branch:  ${branch}"
  echo "Commit:  ${commit}"
  echo "App:     ${APP_NAME} (port ${PORT})"
  echo "Env file:${ENV_FILE}"

  if [[ -n "$(git status --porcelain 2>/dev/null || true)" ]]; then
    echo "WARNING: working tree has uncommitted changes — they will be included in this build."
  fi
}

prepare_env() {
  if [[ -f "$ENV_FILE" ]]; then
    echo "Using ${ENV_FILE} → .env.local (Next.js build input)"
    cp "$ENV_FILE" .env.local
  elif [[ -f .env.local ]]; then
    echo "Using existing .env.local"
  else
    echo "Missing ${ENV_FILE} (or .env.local)."
    if [[ -f "$EXAMPLE_FILE" ]]; then
      echo "Copy ${EXAMPLE_FILE} to ${ENV_FILE} and set NEXT_PUBLIC_API_URL."
    else
      echo "Create ${ENV_FILE} with NEXT_PUBLIC_API_URL=..."
    fi
    exit 1
  fi

  if ! grep -q '^NEXT_PUBLIC_API_URL=' .env.local; then
    echo "NEXT_PUBLIC_API_URL is required in .env.local / ${ENV_FILE}"
    exit 1
  fi

  echo "NEXT_PUBLIC_API_URL=$(grep '^NEXT_PUBLIC_API_URL=' .env.local | head -1 | cut -d= -f2-)"
}

install_and_build() {
  mkdir -p deploy/logs

  echo "Installing dependencies..."
  if [[ -f package-lock.json ]]; then
    npm ci
  else
    npm install
  fi

  # Stale Turbopack/webpack chunks cause ChunkLoadError / CSS 500s after redeploy.
  echo "Cleaning previous Next.js build output..."
  rm -rf .next

  echo "Building portal (${ENV_NAME}) with webpack (avoids Turbopack CSS/JS chunk 500s)..."
  npm run build

  if [[ ! -d .next ]]; then
    echo "ERROR: .next was not created — build failed."
    exit 1
  fi

  if [[ ! -d .next/static/chunks ]]; then
    echo "ERROR: .next/static/chunks is missing — build output is incomplete."
    exit 1
  fi

  local css_count js_count turbo_count
  css_count="$(find .next/static -type f -name '*.css' | wc -l | tr -d ' ')"
  js_count="$(find .next/static/chunks -type f -name '*.js' 2>/dev/null | wc -l | tr -d ' ')"
  turbo_count="$(find .next/static/chunks -type f -name 'turbopack-*.js' 2>/dev/null | wc -l | tr -d ' ')"
  echo "Build OK (${css_count} css, ${js_count} js chunks, ${turbo_count} turbopack files)."

  if [[ "$css_count" -lt 1 ]]; then
    echo "ERROR: no CSS files in .next/static — login will look unstyled."
    exit 1
  fi

  if [[ "$turbo_count" -gt 0 ]]; then
    echo "ERROR: Turbopack chunks found after build. Expected webpack output."
    echo "Check package.json build script is: next build --webpack"
    find .next/static/chunks -name 'turbopack-*.js' | head
    exit 1
  fi

  if [[ ! -d .next/static/css ]]; then
    echo "ERROR: .next/static/css missing — webpack CSS output not present."
    exit 1
  fi
}

free_port() {
  local pids
  # Orphan next/node processes left after pm2 delete cause EADDRINUSE.
  pids="$(lsof -tiTCP:"${PORT}" -sTCP:LISTEN 2>/dev/null || true)"
  if [[ -z "$pids" ]]; then
    echo "Port ${PORT} is free."
    return 0
  fi

  echo "Port ${PORT} still in use by PID(s): ${pids} — stopping them..."
  # shellcheck disable=SC2086
  kill $pids 2>/dev/null || true
  sleep 1
  pids="$(lsof -tiTCP:"${PORT}" -sTCP:LISTEN 2>/dev/null || true)"
  if [[ -n "$pids" ]]; then
    echo "Force killing PID(s): ${pids}"
    # shellcheck disable=SC2086
    kill -9 $pids 2>/dev/null || true
    sleep 1
  fi

  if lsof -tiTCP:"${PORT}" -sTCP:LISTEN >/dev/null 2>&1; then
    echo "ERROR: could not free port ${PORT}."
    lsof -iTCP:"${PORT}" -sTCP:LISTEN || true
    exit 1
  fi
  echo "Port ${PORT} is now free."
}

start_or_restart_pm2() {
  echo "Starting / restarting PM2 app: ${APP_NAME}"

  if ! command -v pm2 >/dev/null 2>&1; then
    echo "ERROR: pm2 is not installed or not on PATH."
    exit 1
  fi

  # Stop managed app first, then clear any orphan listener on the port.
  if pm2 describe "$APP_NAME" >/dev/null 2>&1; then
    pm2 delete "$APP_NAME"
  fi
  free_port

  pm2 start ecosystem.config.cjs --only "$APP_NAME"
  pm2 save

  sleep 2
  if ! pm2 describe "$APP_NAME" >/dev/null 2>&1; then
    echo "ERROR: ${APP_NAME} is not running after start."
    pm2 logs "$APP_NAME" --lines 40 --nostream || true
    exit 1
  fi

  local status
  status="$(pm2 jlist 2>/dev/null | node -e "
    const apps=JSON.parse(require('fs').readFileSync(0,'utf8'));
    const app=apps.find(a=>a.name==='${APP_NAME}');
    if(!app){process.exit(2)}
    process.stdout.write(String(app.pm2_env.status||''));
  " 2>/dev/null || true)"

  if [[ "$status" != "online" ]]; then
    echo "ERROR: ${APP_NAME} status is '${status:-unknown}' (expected online). Check port ${PORT}:"
    lsof -iTCP:"${PORT}" -sTCP:LISTEN || true
    tail -n 40 "deploy/logs/pm2-error-${ENV_NAME}.log" || true
    exit 1
  fi

  echo "PM2 status:"
  pm2 show "$APP_NAME" | sed -n '1,25p' || pm2 status "$APP_NAME"
}

print_done() {
  echo ""
  echo "Done. ${ENV_NAME} portal should be running on http://127.0.0.1:${PORT}"
  echo "Public host (nginx): sandbox / UAT should proxy to this port."
  echo "Check status: pm2 status ${APP_NAME}"
  echo "View logs:    pm2 logs ${APP_NAME}  (also: deploy/logs/pm2-error-uat.log)"
  echo "Smoke test:   curl -sI http://127.0.0.1:${PORT}/login | head"
  echo ""
  echo "After deploy, purge Cloudflare cache for the portal host (or hard-refresh)."
  echo "Stale HTML can keep requesting old /_next/static/chunks/*.css that 500."
}
