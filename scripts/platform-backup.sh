#!/usr/bin/env bash
# 平台自备份快照(部署控制面任务 9.2):Mosaic 库 + forge(Gitea)数据目录。
#
# 幂等可重复;产物写入 BACKUP_DIR(默认 ./backups/<时间戳>/),包含清单
# 与 sha256 校验文件。SQLite 用 .backup(在线安全);forge 数据目录打包时
# 排除临时文件。凭据不进备份清单;备份文件含业务数据,存放路径由部署者
# 按环境管控(建议加密卷或离线介质)。
#
# 用法:
#   SQLITE_DB=/data/sqlite/mosaic.db FORGE_DATA=/var/lib/docker/volumes/... \
#     bash scripts/platform-backup.sh
#
# 可选:
#   BACKUP_DIR   产物目录(默认 ./backups/<timestamp>)
#   RETENTION    保留份数(默认 7;更旧的快照删除)
set -euo pipefail

SQLITE_DB="${SQLITE_DB:-}"
FORGE_DATA="${FORGE_DATA:-}"
RETENTION="${RETENTION:-7}"
STAMP="$(date +%Y%m%d%H%M%S)"
BACKUP_DIR="${BACKUP_DIR:-./backups/$STAMP}"

say() { printf '[platform-backup] %s\n' "$*"; }
mkdir -p "$BACKUP_DIR"
MANIFEST="$BACKUP_DIR/MANIFEST.txt"
: > "$MANIFEST"
echo "snapshot: $STAMP" >> "$MANIFEST"

if [ -n "$SQLITE_DB" ]; then
  [ -f "$SQLITE_DB" ] || { say "sqlite db not found: $SQLITE_DB"; exit 1; }
  out="$BACKUP_DIR/mosaic.db"
  sqlite3 "$SQLITE_DB" ".backup '$out'"
  echo "mosaic.db <- $SQLITE_DB (sqlite .backup)" >> "$MANIFEST"
  say "mosaic database snapshotted"
else
  echo "mosaic.db <- (skipped: SQLITE_DB not set)" >> "$MANIFEST"
fi

if [ -n "$FORGE_DATA" ]; then
  [ -d "$FORGE_DATA" ] || { say "forge data dir not found: $FORGE_DATA"; exit 1; }
  out="$BACKUP_DIR/forge-data.tar.gz"
  tar -czf "$out" -C "$FORGE_DATA" --exclude='*.tmp' --exclude='tmp' .
  echo "forge-data.tar.gz <- $FORGE_DATA (tar, tmp excluded)" >> "$MANIFEST"
  say "forge data archived"
else
  echo "forge-data.tar.gz <- (skipped: FORGE_DATA not set)" >> "$MANIFEST"
fi

# 校验清单(备份完整性;不含任何凭据)
( cd "$BACKUP_DIR" && shasum -a 256 ./* 2>/dev/null | grep -v MANIFEST > SHA256SUMS || true )
echo "SHA256SUMS generated" >> "$MANIFEST"

# 保留策略
if [ "$RETENTION" -gt 0 ]; then
  base="$(dirname "$BACKUP_DIR")"
  ls -1dt "$base"/*/ 2>/dev/null | tail -n +$((RETENTION + 1)) | while read -r old; do
    rm -rf "$old"
    say "pruned $old"
  done
fi

say "done: $BACKUP_DIR (see MANIFEST.txt)"
