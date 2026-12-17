#!/bin/bash
# Backup in VictoriaMetrics zurückspielen (per SSH auf der NAS, im Ordner mit docker-compose.yml und .env).
# Ruft restore.sh im backup-Container auf; ohne SSH geht dasselbe im Container Manager (README → Backup → Wiederherstellen).
#
#   ./restore.sh <backup.native.gz>            Daten aus dem Backup ergänzen (vorhandene bleiben, doppelte Werte werden zusammengeführt)
#   ./restore.sh <backup.native.gz> --leeren   vorher alle Hofwatt-Daten löschen (z. B. nach Fehlbedienung)
#
# Die Datei muss im Backup-Ordner liegen ($HOFWATT_DATA/backup/voll/ oder …/monat/).
set -euo pipefail
cd "$(dirname "$0")"

file=${1:-}
[ -f "$file" ] || { echo "Aufruf: ./restore.sh <datei.native.gz> [--leeren]"; exit 1; }
env_get() { grep -E "^$1=" .env 2>/dev/null | tail -1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//' || true; }
DATA=$(env_get HOFWATT_DATA); DATA=${DATA:-./data}
backup_dir=$(realpath "$DATA/backup"); path=$(realpath "$file")
case "$path" in
  "$backup_dir"/*) ;;
  *) echo "Die Datei muss unter $backup_dir liegen (dorthin kopieren und erneut aufrufen)."; exit 1 ;;
esac
SUDO=""; docker info >/dev/null 2>&1 || SUDO="sudo"
if $SUDO docker compose version >/dev/null 2>&1; then COMPOSE="$SUDO docker compose"; else COMPOSE="$SUDO docker-compose"; fi
exec $COMPOSE exec backup restore.sh "/backup/${path#"$backup_dir"/}" ${2:+"$2"}
