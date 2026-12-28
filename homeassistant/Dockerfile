# Hofwatt als Home-Assistant-Add-on: Datenbank, Telegraf, App und Backup in einem Image, den MQTT-Broker stellt
# Home Assistant. Gebaut wird aus dem Hauptordner: docker build -f homeassistant/Dockerfile .
# Versionen wie in docker-compose.yml, telegraf/Dockerfile und app/Dockerfile (prüft test_homeassistant.py)
FROM victoriametrics/victoria-metrics:v1.106.1 AS victoriametrics
FROM telegraf:1.32.3 AS telegraf

FROM python:3.12-slim
RUN apt-get update && apt-get install -y --no-install-recommends curl && rm -rf /var/lib/apt/lists/*
COPY --from=victoriametrics /victoria-metrics-prod /usr/local/bin/victoria-metrics
COPY --from=telegraf /usr/bin/telegraf /usr/local/bin/telegraf
COPY telegraf/telegraf.conf /etc/telegraf/telegraf.conf
COPY backup/backup.sh /usr/local/bin/backup.sh
RUN ln -s /config /appdata  # hier sucht backup.sh die Einstellungen der App
WORKDIR /app
COPY app/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY app/hofwatt ./hofwatt
COPY app/static ./static
COPY homeassistant/run.py /run.py
LABEL io.hass.type="app" io.hass.arch="aarch64|amd64"
CMD ["python", "-u", "/run.py"]
