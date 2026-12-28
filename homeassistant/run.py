"""Startet im Home-Assistant-Add-on alle Hofwatt-Dienste in einem Container und hält sie am Laufen.

Entspricht docker-compose.yml, nur ohne eigenen MQTT-Broker: Die Zugangsdaten zum Mosquitto-Add-on nennt der Supervisor.
Die Optionen aus der Add-on-Konfiguration werden zu denselben Umgebungsvariablen wie dort.
"""

import json
import os
import secrets
import signal
import subprocess
import sys
import time
import urllib.request
from datetime import datetime

BACKUP_AT = "02:30"
CHECK_SECONDS = 5  # so oft wird geprüft, ob alles läuft; ein abgestürzter Dienst startet beim nächsten Mal neu


def log(text: str) -> None:
    print(f"hofwatt: {text}", flush=True)


def environment(options: dict, delete_key: str) -> dict[str, str]:
    return {
        "VM_URL": "http://127.0.0.1:8428",
        "VM_DELETE_KEY": delete_key,
        "BACKUP_DIR": "/share/hofwatt",
        "HOFWATT_EINSTELLUNGEN": "/config/einstellungen.json",
        "HOFWATT_EINSTELLUNGEN_PIN": options.get("einstellungen_pin") or "",
        "HOFWATT_FAKTOR_Z1": str(options["faktor_z1"]),
        "HOFWATT_FAKTOR_Z2": str(options["faktor_z2"]),
        "HOFWATT_MAX_KW": str(options["max_kw"]),
        "HOFWATT_LEISTUNG_INVERTIERT": ",".join(z for z in ("z1", "z2") if options.get(f"leistung_invertiert_{z}")),
    }


def commands(delete_key: str) -> dict[str, list[str]]:
    return {
        "victoriametrics": [
            "victoria-metrics",
            "-storageDataPath=/data/victoriametrics",
            "-retentionPeriod=100y",
            "-httpListenAddr=:8428",
            "-search.latencyOffset=5s",
            "-dedup.minScrapeInterval=1ms",
            f"-deleteAuthKey={delete_key}",
        ],
        "app": ["uvicorn", "hofwatt.main:app", "--host", "0.0.0.0", "--port", "8080", "--proxy-headers", "--no-access-log"],
        "telegraf": ["telegraf", "--config", "/etc/telegraf/telegraf.conf"],
    }


def mqtt_environment(service: dict) -> dict[str, str]:
    scheme = "ssl" if service.get("ssl") else "tcp"
    return {
        "MQTT_SERVER": f"{scheme}://{service['host']}:{service['port']}",
        "MQTT_USER": service.get("username") or "",
        "MQTT_PASSWORD": service.get("password") or "",
    }


def ask_supervisor() -> dict | None:
    """Zugangsdaten des MQTT-Brokers, None solange Home Assistant keinen kennt."""
    request = urllib.request.Request(
        "http://supervisor/services/mqtt", headers={"Authorization": f"Bearer {os.environ.get('SUPERVISOR_TOKEN', '')}"}
    )
    try:
        with urllib.request.urlopen(request, timeout=10) as r:
            return json.load(r)["data"]
    except (OSError, ValueError, KeyError):  # HTTPError ist ein OSError
        return None


def backup_due(now: datetime, last: str) -> bool:
    return now.strftime("%H:%M") >= BACKUP_AT and now.date().isoformat() != last


def main() -> None:
    with open("/data/options.json", encoding="utf-8") as f:
        options = json.load(f)
    delete_key = secrets.token_hex(16)  # Löschen braucht im Add-on niemand; der Schlüssel gilt nur bis zum nächsten Start
    env = {**os.environ, **environment(options, delete_key)}
    cmds = commands(delete_key)
    running: dict[str, subprocess.Popen] = {}
    waiting_for_mqtt = False
    # Nach einem Start am Tag kein Backup nachholen, erst wieder in der nächsten Nacht
    now = datetime.now()
    last_backup = now.date().isoformat() if backup_due(now, "") else ""

    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    try:
        while True:
            for name, cmd in cmds.items():
                if name in running:
                    code = running[name].poll()
                    if code is None:
                        continue
                    log(f"{name} wurde beendet (Code {code}) und startet neu")
                    del running[name]
                extra = {}
                if name == "telegraf":
                    service = ask_supervisor()
                    if not service:
                        if not waiting_for_mqtt:
                            log("Kein MQTT-Broker gefunden. Bitte das Add-on „Mosquitto broker“ installieren und starten – Hofwatt verbindet sich dann von selbst.")
                        waiting_for_mqtt = True
                        continue
                    waiting_for_mqtt = False
                    extra = mqtt_environment(service)
                    log(f"MQTT-Broker: {extra['MQTT_SERVER']}")
                running[name] = subprocess.Popen(cmd, env={**env, **extra})
            now = datetime.now()
            if backup_due(now, last_backup):
                last_backup = now.date().isoformat()
                running["backup"] = subprocess.Popen(["bash", "/usr/local/bin/backup.sh"], env=env)
            time.sleep(CHECK_SECONDS)
    finally:
        signal.signal(signal.SIGTERM, signal.SIG_IGN)
        # Datenbank zuletzt, damit Telegraf seine letzten Werte noch loswird
        for name in ("backup", "telegraf", "app", "victoriametrics"):
            if name in running:
                running[name].terminate()
                try:
                    running[name].wait(12)
                except subprocess.TimeoutExpired:
                    log(f"{name} reagiert nicht und wird abgebrochen")
                    running[name].kill()


if __name__ == "__main__":
    main()
