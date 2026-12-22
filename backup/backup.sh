#!/bin/sh
# Nächtliches Backup aus VictoriaMetrics (läuft im backup-Container, auch manuell aufrufbar):
#   docker compose exec backup /usr/local/bin/backup.sh
#
# /backup/voll/hofwatt-JJJJ-MM-TT.native.gz   verlustfreier Komplett-Export (für restore.sh), rotiert
# /backup/monat/hofwatt-JJJJ-MM.native.gz     erster Stand des Monats, rotiert
# /backup/csv/JJJJ/hofwatt-JJJJ-MM-TT.csv.gz  lesbare Tagesdatei (Vortag, fehlende der letzten 7 Tage werden nachgeholt), wird nie gelöscht
# /backup/voll/hofwatt-JJJJ-MM-TT.einstellungen.json  Einstellungen der App (Preise, PV-Anlagen, Zählertausch), rotiert
#
# Ist die Datenbank nicht erreichbar oder plötzlich leer, bricht das Skript ab: Es entsteht keine leere Datei und es wird
# nichts rotiert. Ist sie viel kleiner als bisher, bleiben die alten Backups ebenfalls liegen.
set -euo pipefail

VM_URL="${VM_URL:-http://victoriametrics:8428}"
DIR="${BACKUP_DIR:-/backup}"
KEEP_DAILY="${BACKUP_KEEP_DAILY:-14}"
KEEP_MONTHLY="${BACKUP_KEEP_MONTHLY:-12}"
MATCH='{__name__=~"strom_.*"}'

today=$(date +%Y-%m-%d)
mkdir -p "$DIR/voll" "$DIR/monat" "$DIR/csv"

log() { echo "$(date '+%Y-%m-%d %H:%M:%S') backup: $*"; }
trap 'rc=$?; rm -f "$DIR"/voll/.*.tmp "$DIR"/csv/*/*.tmp; [ "$rc" = 0 ] || log "FEHLER – abgebrochen, bestehende Backups bleiben unverändert"' EXIT

case "${VM_DELETE_KEY:-}" in
  ""|bitte-aendern*) log "WARNUNG: Der Löschschlüssel VM_DELETE_KEY fehlt oder ist noch der öffentlich bekannte Platzhalter – wer die Datenbank erreicht, kann alle Messwerte löschen. Bei victoriametrics (-deleteAuthKey) und backup dieselbe eigene Zeichenfolge eintragen." ;;
esac

# 0) Einstellungen der App (klein, unabhängig von der Datenbank)
if [ -f /appdata/einstellungen.json ]; then
  cp /appdata/einstellungen.json "$DIR/voll/.einstellungen.tmp"
  mv "$DIR/voll/.einstellungen.tmp" "$DIR/voll/hofwatt-$today.einstellungen.json"
fi

# 1) Komplett-Export im VictoriaMetrics-Format
tmp="$DIR/voll/.hofwatt-$today.native.gz.tmp"
curl -fsS --get "$VM_URL/api/v1/export/native" --data-urlencode "match[]=$MATCH" | gzip -6 > "$tmp"
if [ "$(gunzip -c "$tmp" 2>/dev/null | head -c 17 | wc -c)" -le 16 ]; then  # 16 Byte = nur der Kopf, keine Messwerte
  if [ -n "$(ls "$DIR"/voll/hofwatt-*.native.gz "$DIR"/monat/hofwatt-*.native.gz 2>/dev/null)" ]; then
    log "Die Datenbank ist leer, frühere Backups sind es nicht. Ist der Ordner der Datenbank richtig eingebunden?"
    exit 1
  fi
  log "noch keine Messwerte – kein Backup nötig"
  exit 0
fi
mv "$tmp" "$DIR/voll/hofwatt-$today.native.gz"
log "Voll-Export $(du -h "$DIR/voll/hofwatt-$today.native.gz" | cut -f1)"

monthly="$DIR/monat/hofwatt-$(date +%Y-%m).native.gz"
if [ ! -f "$monthly" ]; then  # normalerweise am 1.; war die NAS da aus, am nächsten Tag
  cp "$DIR/voll/hofwatt-$today.native.gz" "$DIR/voll/.monat.tmp"
  mv "$DIR/voll/.monat.tmp" "$monthly"
fi

# 2) CSV je Tag (Ortszeit), für Excel & Co. Tage ohne Messwerte bekommen keine Datei und werden später erneut versucht.
now=$(date +%s)
for n in 1 2 3 4 5 6 7; do
  day=$(date -d "@$(( now - n * 86400 ))" +%Y-%m-%d)
  next=$(date -d "@$(( now - (n - 1) * 86400 ))" +%Y-%m-%d)
  year=${day%%-*}
  csv="$DIR/csv/$year/hofwatt-$day.csv.gz"
  [ -f "$csv" ] && continue
  mkdir -p "$DIR/csv/$year"
  curl -fsS --get "$VM_URL/api/v1/export/csv" \
    --data-urlencode "match[]=$MATCH" \
    --data-urlencode "format=__name__,zaehler,__timestamp__:rfc3339,__value__" \
    --data-urlencode "start=$(date -d "$day 00:00:00" +%s)" \
    --data-urlencode "end=$(( $(date -d "$next 00:00:00" +%s) - 1 ))" > "$csv.raw.tmp"
  [ -s "$csv.raw.tmp" ] || continue
  { echo "metrik,zaehler,zeit_utc,wert"; cat "$csv.raw.tmp"; } | gzip -6 > "$csv.tmp"
  rm -f "$csv.raw.tmp"
  mv "$csv.tmp" "$csv"
  log "CSV $day"
done

# 3) Rotation. Messwerte werden nur mehr – schrumpft der Export auf weniger als die Hälfte, stimmt etwas nicht.
size=$(wc -c < "$DIR/voll/hofwatt-$today.native.gz")
largest=$(ls -lS "$DIR"/voll/hofwatt-*.native.gz | awk 'NR == 1 { print $5 }')
if [ $((size * 2)) -lt "$largest" ]; then
  log "WARNUNG: Der Export ist viel kleiner als frühere ($size statt $largest Byte), alte Backups werden deshalb nicht gelöscht. Ist der Ordner der Datenbank richtig eingebunden? Falls das so gewollt ist, die alten Dateien in voll/ von Hand löschen."
  exit 0
fi
ls -1t "$DIR/voll"/hofwatt-*.native.gz 2>/dev/null | tail -n +$((KEEP_DAILY + 1)) | xargs -r rm -f || true  # leerer Ordner ist kein Fehler
ls -1t "$DIR/voll"/hofwatt-*.einstellungen.json 2>/dev/null | tail -n +$((KEEP_DAILY + 1)) | xargs -r rm -f || true
ls -1t "$DIR/monat"/hofwatt-*.native.gz 2>/dev/null | tail -n +$((KEEP_MONTHLY + 1)) | xargs -r rm -f || true  # leerer Ordner ist kein Fehler
log "fertig"
