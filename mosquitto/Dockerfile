# MQTT-Broker für Hofwatt: offizielles Image + eigene Konfiguration, damit auf der NAS keine Dateien nötig sind
FROM eclipse-mosquitto:2.0.20
COPY mosquitto.conf /mosquitto/config/mosquitto.conf
COPY start.sh /start.sh
ENTRYPOINT ["/bin/sh", "/start.sh"]
