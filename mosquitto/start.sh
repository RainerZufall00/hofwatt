#!/bin/sh
# Passwortdatei bei jedem Start aus MQTT_USER / MQTT_PASSWORD erzeugen, dann den Broker starten.
set -e
case "${MQTT_PASSWORD:-}" in
  "" | bitte-aendern*)
    echo "FEHLER: MQTT_PASSWORD fehlt oder steht noch auf „bitte-aendern“. In der Docker-Konfiguration (Container Manager: Projekt hofwatt → YAML) ein eigenes Passwort eintragen." >&2
    sleep 30  # nicht im Sekundentakt neu starten
    exit 1 ;;
esac
mosquitto_passwd -c -b /mosquitto/passwd "${MQTT_USER:-hofwatt}" "$MQTT_PASSWORD"
chown -R mosquitto:mosquitto /mosquitto/data
chown mosquitto:mosquitto /mosquitto/passwd
chmod 0600 /mosquitto/passwd
exec /usr/sbin/mosquitto -c /mosquitto/config/mosquitto.conf
