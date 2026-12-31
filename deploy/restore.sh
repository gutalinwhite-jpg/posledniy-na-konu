#!/bin/sh
set -eu
if [ "$#" -ne 1 ]; then
  echo "Usage: $0 backups/bridge-YYYYMMDD-HHMMSS.dump" >&2
  exit 2
fi
if [ ! -f "$1" ]; then echo "Backup file not found: $1" >&2; exit 2; fi
echo "WARNING: this replaces the current Bridge Icon database."
read -r -p "Type RESTORE to continue: " CONFIRM
[ "$CONFIRM" = "RESTORE" ] || exit 1
docker compose exec -T db pg_restore -U bridge -d bridge --clean --if-exists < "$1"
echo "Restore completed."
