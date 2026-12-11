#!/usr/bin/env bash
# Stop the DMS stack.  Usage: ./down.sh [--clean]   (--clean also deletes DB/uploads volumes)
set -euo pipefail
cd "$(dirname "$0")"
env_file=.env; [ -f .env ] || env_file=.env.dev
if [ "${1:-}" = "--clean" ]; then
  docker compose --env-file "$env_file" down -v --remove-orphans
  echo "Stopped and removed volumes (database reset to demo data on next up)."
else
  docker compose --env-file "$env_file" down --remove-orphans
  echo "Stopped. Data volumes kept."
fi
