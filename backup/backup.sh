#!/bin/sh
# Nächtliches Backup aus VictoriaMetrics (läuft im backup-Container, auch manuell aufrufbar):
#   docker compose exec backup /usr/local/bin/backup.sh
#
# /backup/voll/hofwatt-JJJJ-MM-TT.native.gz   verlustfreier Komplett-Export (für restore.sh), rotiert
# /backup/monat/hofwatt-JJJJ-MM.native.gz     Stand am Monatsersten, rotiert
# /backup/csv/JJJJ/hofwatt-JJJJ-MM-TT.csv.gz  lesbare Tagesdatei des Vortags, wird nie gelöscht
set -eu

VM_URL="${VM_URL:-http://victoriametrics:8428}"
DIR="${BACKUP_DIR:-/backup}"
KEEP_DAILY="${BACKUP_KEEP_DAILY:-14}"
KEEP_MONTHLY="${BACKUP_KEEP_MONTHLY:-12}"
MATCH='{__name__=~"strom_.*"}'

today=$(date +%Y-%m-%d)
mkdir -p "$DIR/voll" "$DIR/monat" "$DIR/csv"

log() { echo "$(date '+%Y-%m-%d %H:%M:%S') backup: $*"; }

# 1) Komplett-Export im VictoriaMetrics-Format
tmp="$DIR/voll/.hofwatt-$today.native.gz.tmp"
curl -fsS --get "$VM_URL/api/v1/export/native" --data-urlencode "match[]=$MATCH" | gzip -6 > "$tmp"
mv "$tmp" "$DIR/voll/hofwatt-$today.native.gz"
log "Voll-Export $(du -h "$DIR/voll/hofwatt-$today.native.gz" | cut -f1)"

if [ "$(date +%d)" = "01" ]; then
  cp "$DIR/voll/hofwatt-$today.native.gz" "$DIR/monat/hofwatt-$(date +%Y-%m).native.gz"
fi

# 2) CSV des Vortags (Ortszeit), für Excel & Co.
yesterday=$(date -d "@$(( $(date +%s) - 86400 ))" +%Y-%m-%d)
start=$(date -d "$yesterday 00:00:00" +%s)
end=$(date -d "$today 00:00:00" +%s)
year=${yesterday%%-*}
mkdir -p "$DIR/csv/$year"
csv="$DIR/csv/$year/hofwatt-$yesterday.csv.gz"
if [ ! -f "$csv" ]; then
  {
    echo "metrik,zaehler,zeit_utc,wert"
    curl -fsS --get "$VM_URL/api/v1/export/csv" \
      --data-urlencode "match[]=$MATCH" \
      --data-urlencode "format=__name__,zaehler,__timestamp__:rfc3339,__value__" \
      --data-urlencode "start=$start" --data-urlencode "end=$((end - 1))"
  } | gzip -6 > "$csv.tmp"
  mv "$csv.tmp" "$csv"
  log "CSV $yesterday"
fi

# 3) Rotation
ls -1t "$DIR/voll"/hofwatt-*.native.gz 2>/dev/null | tail -n +$((KEEP_DAILY + 1)) | xargs -r rm -f
ls -1t "$DIR/monat"/hofwatt-*.native.gz 2>/dev/null | tail -n +$((KEEP_MONTHLY + 1)) | xargs -r rm -f
log "fertig"
