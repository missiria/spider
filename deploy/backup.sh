#!/usr/bin/env bash
# Nightly dump of the Spider database (MISS-0095). Run as root on the VPS, see deploy/PRODUCTION.md.
# Usage: deploy/backup.sh [target directory]. A dump is kept only when it is complete.
set -euo pipefail
umask 077
DIR="${1:-/var/backups/spider}"
DB="${SPIDER_DB:-pro_spider_app_db}"
KEEP_DAYS=14
mkdir -p "$DIR"
OUT="$DIR/spider-$(date +%F-%H%M%S).sql.gz"
trap 'rm -f "$OUT.tmp"' EXIT
mysqldump --single-transaction --quick --routines --triggers --no-tablespaces "$DB" | gzip > "$OUT.tmp"
[[ "$(gunzip -c "$OUT.tmp" | tail -n 1)" == *"Dump completed"* ]] || { echo "spider backup: incomplete dump" >&2; exit 1; }
mv "$OUT.tmp" "$OUT"
# Old dumps go only after a new complete one exists.
find "$DIR" -maxdepth 1 -type f -name 'spider-*.sql.gz' -mtime "+$KEEP_DAYS" -delete
echo "spider backup: $OUT ($(stat -c %s "$OUT") bytes)"
