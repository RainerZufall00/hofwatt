#!/bin/sh
# Backup in VictoriaMetrics zurückspielen. Läuft im backup-Container:
#   Container Manager → Container → hofwatt-backup-1 → Terminal → Erstellen → „sh“, dann z. B.
#   restore.sh /backup/voll/hofwatt-2027-03-01.native.gz            Daten aus dem Backup ergänzen (vorhandene bleiben)
#   restore.sh /backup/voll/hofwatt-2027-03-01.native.gz --leeren   vorher alle Hofwatt-Daten löschen (z. B. nach Fehlbedienung)
# Vorhandene Backups anzeigen: ls /backup/voll /backup/monat
set -eu

VM="${VM_URL:-http://victoriametrics:8428}"
file=${1:-}
[ -f "$file" ] || { echo "Aufruf: restore.sh <datei.native.gz> [--leeren]"; echo "Vorhandene Backups:"; ls /backup/voll /backup/monat 2>/dev/null | grep native; exit 1; }
# Erst prüfen, dann fragen und löschen: Mit einer beschädigten Datei wären sonst alle Messwerte weg.
gzip -t "$file" || { echo "Das Backup ist beschädigt oder unvollständig – nichts geändert. Bitte eine andere Datei nehmen."; exit 1; }
[ "$(gunzip -c "$file" 2>/dev/null | head -c 17 | wc -c)" -gt 16 ] || { echo "Das Backup enthält keine Messwerte – nichts geändert."; exit 1; }  # 16 Byte = nur der Kopf
curl -fsS "$VM/health" >/dev/null || { echo "VictoriaMetrics unter $VM nicht erreichbar."; exit 1; }

count() { curl -fsS --get "$VM/api/v1/query" --data-urlencode 'query=sum(count_over_time({__name__=~"strom_.*"}[36500d]))' | grep -o '"[0-9]*"]' | tr -d '"]' || echo 0; }

echo "Backup:        $file ($(du -h "$file" | cut -f1))"
echo "Werte jetzt:   $(count)"
if [ "${2:-}" = "--leeren" ]; then
  printf 'ALLE Hofwatt-Messwerte löschen und durch das Backup ersetzen? (ja/nein) '; read -r a
  [ "$a" = "ja" ] || { echo "Abgebrochen."; exit 1; }
  curl -fsS --get "$VM/api/v1/admin/tsdb/delete_series" --data-urlencode 'match[]={__name__=~"strom_.*"}' --data-urlencode "authKey=${VM_DELETE_KEY:-}"
  echo "Gelöscht."
else
  printf 'Backup einspielen? (ja/nein) '; read -r a
  [ "$a" = "ja" ] || { echo "Abgebrochen."; exit 1; }
fi

gunzip -c "$file" | curl -fsS -X POST --data-binary @- "$VM/api/v1/import/native"
curl -fsS "$VM/internal/force_flush" >/dev/null 2>&1 || true
sleep 2
echo "Fertig. Werte jetzt: $(count)"
echo "Hinweis: Die App zeigt die Daten sofort; ältere Zeiträume und die Akku-Seite erscheinen spätestens nach 10 Minuten."
