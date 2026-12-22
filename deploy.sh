#!/bin/bash
# Hofwatt auf der NAS installieren bzw. aktualisieren.
#
#   ./deploy.sh            neuesten Stand von GitHub (Branch main) holen, Images laden, starten
#   ./deploy.sh <commit>   bestimmten Stand ausrollen (z. B. zum Zurückrollen: ./deploy.sh a1b2c3d)
#
# Läuft per SSH auf der Synology im Repo-Ordner (z. B. /volume1/docker/hofwatt).
set -euo pipefail
cd "$(dirname "$0")"

say() { printf '\n\033[1m▸ %s\033[0m\n' "$*"; }
fail() { printf '\n\033[31m✗ %s\033[0m\n' "$*" >&2; exit 1; }

[ -f .env ] || fail ".env fehlt. Vorlage kopieren und anpassen: cp .env.example .env"
[ -z "$(tail -c 1 .env)" ] || echo >> .env  # letzte Zeile abschließen, sonst klebt ein neuer Eintrag daran
env_get() { grep -E "^$1=" .env | tail -1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//' || true; }
DATA=$(env_get HOFWATT_DATA); DATA=${DATA:-./data}
APP_PORT=$(env_get APP_PORT); APP_PORT=${APP_PORT:-8080}
VM_PORT=$(env_get VM_PORT); VM_PORT=${VM_PORT:-8428}
grep -q '^MQTT_PASSWORD=bitte-aendern' .env && fail "Bitte zuerst MQTT_PASSWORD in der .env ändern."
if [ -z "$(env_get VM_DELETE_KEY)" ]; then
  # Ohne Schlüssel könnte jedes Gerät im Heimnetz Messwerte löschen
  sed -i '/^VM_DELETE_KEY=/d' .env
  echo "VM_DELETE_KEY=$(head -c 24 /dev/urandom | base64 | tr -dc 'A-Za-z0-9')" >> .env
  echo "Löschschlüssel für die Datenbank erzeugt (VM_DELETE_KEY in .env)."
fi
if [ -z "$(env_get HOFWATT_EINSTELLUNGEN_PIN)" ]; then
  # PIN für die Seite „Einstellungen“ in der App (ansehen geht ohne, ändern nur mit PIN)
  sed -i '/^HOFWATT_EINSTELLUNGEN_PIN=/d' .env
  echo "HOFWATT_EINSTELLUNGEN_PIN=$(printf '%06d' $(( $(od -An -N4 -tu4 /dev/urandom | tr -d ' ') % 1000000 )))" >> .env
  echo "PIN für die Einstellungen erzeugt: $(env_get HOFWATT_EINSTELLUNGEN_PIN) (HOFWATT_EINSTELLUNGEN_PIN in .env)"
fi
OLD=$(grep -oE '^HOFWATT_(ZAEHLERTAUSCH|STROMPREIS_CT|EINSPEISEVERGUETUNG_CT|AKKUPREIS_EUR_KWH|AKKU_[A-Z_]+)=' .env | tr -d '=' | tr '\n' ' ' || true)
if [ -n "$OLD" ]; then
  printf '\033[33m! Diese Einträge in der .env werden nicht mehr gelesen: %s\n  Die Werte gehören jetzt auf die Seite „Einstellungen“ in der App. Danach die Zeilen aus der .env löschen.\033[0m\n' "$OLD"
fi

# Docker auf der Synology braucht meist sudo; Compose heißt je nach Version „docker compose“ oder „docker-compose“
SUDO=""; docker info >/dev/null 2>&1 || SUDO="sudo"
if $SUDO docker compose version >/dev/null 2>&1; then COMPOSE="$SUDO docker compose"; else COMPOSE="$SUDO docker-compose"; fi

say "Code aktualisieren"
git fetch --quiet origin
if [ -n "${1:-}" ]; then
  git checkout --quiet --detach "$1"
else
  git checkout --quiet main
  git pull --ff-only --quiet origin main
fi
echo "Stand: $(git log -1 --format='%h – %s (%cd)' --date=short)"

say "Datenordner prüfen ($DATA)"
mkdir -p "$DATA/victoriametrics" "$DATA/mosquitto" "$DATA/backup" "$DATA/app"

say "Images laden"
# App und Backup baut GitHub bei jedem Push (Tag sha-<commit>). Gibt es sie für diesen Stand nicht – noch im Bau,
# älterer Stand oder kein Zugriff auf ghcr.io –, baut die NAS sie selbst.
TAG="sha-$(git rev-parse HEAD | cut -c1-7)"
sed -i '/^HOFWATT_TAG=/d' .env
echo "HOFWATT_TAG=$TAG" >> .env
OWN="app backup mosquitto telegraf"
$COMPOSE pull --quiet victoriametrics
$COMPOSE pull --quiet $OWN 2>/dev/null || true
if $SUDO docker image inspect $(for i in $OWN; do echo "ghcr.io/rainerzufall00/hofwatt-$i:$TAG"; done) >/dev/null 2>&1; then
  echo "Fertige Images geladen ($TAG)."
else
  echo "Fertige Images für $TAG nicht verfügbar – baue auf der NAS (dauert einige Minuten)."
  echo "  (Images bei GitHub nicht öffentlich oder direkt nach einem Push noch im Bau – siehe README → „Wenn etwas nicht stimmt“.)"
  $COMPOSE build --pull $OWN
fi

say "Dienste starten"
$COMPOSE up -d --remove-orphans --no-build

say "Warten, bis alles läuft"
ok=""
for _ in $(seq 1 30); do
  if curl -fsS "http://localhost:$VM_PORT/health" >/dev/null 2>&1 && curl -fsS "http://localhost:$APP_PORT/healthz" >/dev/null 2>&1; then ok=1; break; fi
  sleep 2
done
$COMPOSE ps
[ -n "$ok" ] || fail "App oder Datenbank antworten nicht. Logs ansehen: $COMPOSE logs --tail 50"

say "Alte Images aufräumen"
$SUDO docker image prune -f >/dev/null
$SUDO docker images --format '{{.Repository}}:{{.Tag}}' | grep -E '^ghcr.io/rainerzufall00/hofwatt-(app|backup|mosquitto|telegraf):' | grep -v ":$TAG\$" | xargs -r $SUDO docker rmi >/dev/null 2>&1 || true

IP=$(hostname -I 2>/dev/null | awk '{print $1}')
printf '\n\033[32m✓ Hofwatt läuft: http://%s:%s\033[0m\n' "${IP:-<NAS-IP>}" "$APP_PORT"
printf '  Einstellungen: http://%s:%s/#einstellungen (PIN: HOFWATT_EINSTELLUNGEN_PIN in der .env)\n' "${IP:-<NAS-IP>}" "$APP_PORT"
