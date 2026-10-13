#!/bin/bash
# Backup in VictoriaMetrics zurückspielen.
#
#   ./restore.sh <backup.native.gz>            Daten aus dem Backup ergänzen (vorhandene bleiben, doppelte Werte werden zusammengeführt)
#   ./restore.sh <backup.native.gz> --leeren   vorher alle Hofwatt-Daten löschen (z. B. nach Fehlbedienung)
#
# Backups liegen unter $HOFWATT_DATA/backup/voll/ (täglich) und …/monat/ (monatlich).
set -euo pipefail
cd "$(dirname "$0")"

file=${1:-}
[ -f "$file" ] || { echo "Aufruf: ./restore.sh <datei.native.gz> [--leeren]"; exit 1; }
env_get() { grep -E "^$1=" .env 2>/dev/null | tail -1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//' || true; }
VM_PORT=$(env_get VM_PORT); VM="http://localhost:${VM_PORT:-8428}"
curl -fsS "$VM/health" >/dev/null || { echo "VictoriaMetrics unter $VM nicht erreichbar."; exit 1; }

count() { curl -fsS --get "$VM/api/v1/query" --data-urlencode 'query=sum(count_over_time({__name__=~"strom_.*"}[36500d]))' | grep -o '"[0-9]*"]' | tr -d '"]' || echo 0; }

echo "Backup:        $file ($(du -h "$file" | cut -f1))"
echo "Werte jetzt:   $(count)"
if [ "${2:-}" = "--leeren" ]; then
  read -r -p "ALLE Hofwatt-Messwerte löschen und durch das Backup ersetzen? (ja/nein) " a
  [ "$a" = "ja" ] || { echo "Abgebrochen."; exit 1; }
  curl -fsS --get "$VM/api/v1/admin/tsdb/delete_series" --data-urlencode 'match[]={__name__=~"strom_.*"}' --data-urlencode "authKey=$(env_get VM_DELETE_KEY)"
  echo "Gelöscht."
else
  read -r -p "Backup einspielen? (ja/nein) " a
  [ "$a" = "ja" ] || { echo "Abgebrochen."; exit 1; }
fi

gunzip -c "$file" | curl -fsS -X POST --data-binary @- "$VM/api/v1/import/native"
curl -fsS "$VM/internal/force_flush" >/dev/null 2>&1 || true
sleep 2
echo "Fertig. Werte jetzt: $(count)"
echo "Hinweis: Die App zeigt die Daten sofort; ältere Zeiträume und die Akku-Seite erscheinen spätestens nach 10 Minuten."
