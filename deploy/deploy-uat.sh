#!/usr/bin/env bash
set -euo pipefail

# Deploy LipaHuru portal — UAT / sandbox
# PM2: lipahuru-portal-uat → 127.0.0.1:3002
# Public site: https://sandbox.lipahuru.co.tz (nginx → :3002)
#
# This script does NOT git pull. On the server, run from the portal repo:
#   git fetch && git checkout uat_changes && git pull
#   bash deploy/deploy-uat.sh
#
# Core API (2FA, CORS) must be deployed separately from the lipahuru-pgw repo.

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=./_common.sh
source "${SCRIPT_DIR}/_common.sh" uat lipahuru-portal-uat 3002

echo "=== LipaHuru Portal · UAT / sandbox deploy ==="
print_deploy_context
prepare_env
install_and_build
start_or_restart_pm2
print_done
