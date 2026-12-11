#!/usr/bin/env bash
# Build and start the DMS stack.
# Usage: ./up.sh [--dev] [--no-build]     (--dev uses .env.dev instead of .env)
set -euo pipefail
cd "$(dirname "$0")"

env_file=.env; build_flag="--build"
for a in "$@"; do
  case "$a" in
    --dev) env_file=.env.dev ;;
    --no-build) build_flag="" ;;
  esac
done

if [ ! -f "$env_file" ]; then
  cp .env.docker.example "$env_file"
  secret=$(openssl rand -hex 32 2>/dev/null || node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")
  sed -i.bak "s/^SESSION_SECRET=.*/SESSION_SECRET=${secret}/" "$env_file"
  [ "$env_file" = .env.dev ] && sed -i.bak "s/^NODE_ENV=.*/NODE_ENV=development/" "$env_file"
  rm -f "$env_file.bak"
  echo "Created $env_file with a generated SESSION_SECRET."
fi

docker compose --env-file "$env_file" up -d $build_flag --wait
port=$(grep -E '^FRONTEND_PORT=' "$env_file" | cut -d= -f2); port=${port:-8080}
echo "DMS is up ($env_file):  http://localhost:${port}   (API: /api)"
