#!/bin/sh
set -eu
mkdir -p backups
STAMP="$(date -u +%Y%m%d-%H%M%S)"
docker compose exec -T db pg_dump -U bridge -d bridge -Fc > "backups/bridge-${STAMP}.dump"
if [ -d data ]; then
  tar -czf "backups/bridge-files-${STAMP}.tar.gz" -C . data
fi
echo "Database backup: backups/bridge-${STAMP}.dump"
[ ! -f "backups/bridge-files-${STAMP}.tar.gz" ] || echo "Avatar/files backup: backups/bridge-files-${STAMP}.tar.gz"
