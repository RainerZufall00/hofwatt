"""Hofwatt-Simulator: erzeugt realistische Zählerdaten für Entwicklung und Test.

1. Historie: Ist die Datenbank leer, werden HISTORY_DAYS Tage im Minutenraster direkt in
   VictoriaMetrics geschrieben – im selben Schema, das Telegraf erzeugt (echte Werte + Rohwerte).
2. Live: Danach sendet er alle 10 s Tasmota-Telegramme (Rohwerte) per MQTT, wie die Hichi-Köpfe.

Eingebaute Störungen: Datenlücken, einzelne 0-Werte (Lesefehler) und ein Ausreißer nach oben.
Anlage: 60 kWp hinter Zähler 1 (Eigenverbrauch), 40 kWp Volleinspeisung (Zähler 2), ~30 MWh Hofverbrauch.
"""

import json
import math
import os
import random
import sys
import time
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

import paho.mqtt.client as mqtt

TZ = ZoneInfo("Europe/Berlin")
VM_URL = os.environ.get("VM_URL", "http://localhost:8428")
MQTT_HOST = os.environ.get("MQTT_HOST", "localhost")
MQTT_PORT = int(os.environ.get("MQTT_PORT", "1883"))
MQTT_USER = os.environ.get("MQTT_USER", "hofwatt")
MQTT_PASSWORD = os.environ.get("MQTT_PASSWORD", "")
FACTOR = {"z1": float(os.environ.get("HOFWATT_FAKTOR_Z1", "50")), "z2": float(os.environ.get("HOFWATT_FAKTOR_Z2", "50"))}
HISTORY_DAYS = int(os.environ.get("HISTORY_DAYS", "590"))
KWP_EIGEN = float(os.environ.get("SIM_KWP_EIGEN", "60"))
KWP_VOLL = float(os.environ.get("SIM_KWP_VOLL", "40"))
LOAD_SCALE = float(os.environ.get("SIM_LOAD_SCALE", "1.0"))
LAT = math.radians(49.5)

# Rohwerte (Display) zu Beginn der Historie
START_RAW = {"z1": {"bezug_kwh": 2310.4, "einspeisung_kwh": 1180.2}, "z2": {"bezug_kwh": 6.2, "einspeisung_kwh": 1420.9}}


class Farm:
    """Wetter, PV-Erzeugung und Hof-Last (alles in kW)."""

    def __init__(self, seed=42):
        self.rnd = random.Random(seed)
        self.day = None
        self.day_clear = 0.7
        self.clear = 0.7
        self.jitter = 0.0

    def step(self, ts: float):
        local = datetime.fromtimestamp(ts, TZ)
        doy = local.timetuple().tm_yday
        if local.date() != self.day:
            self.day = local.date()
            summer = 0.5 + 0.5 * math.sin(2 * math.pi * (doy - 80) / 365)
            target = 0.85 + 0.15 * self.rnd.random() if self.rnd.random() < 0.25 + 0.35 * summer else 0.1 + 0.6 * self.rnd.random()
            self.day_clear = 0.45 * self.day_clear + 0.55 * target
        utc_h = (ts % 86400) / 3600
        decl = math.radians(23.44) * math.sin(2 * math.pi * (284 + doy) / 365)

        def sun(shift):
            ha = math.radians((utc_h - 11.3 + shift) * 15)
            return math.sin(LAT) * math.sin(decl) + math.cos(LAT) * math.cos(decl) * math.cos(ha)

        variability = (1 - self.day_clear) * 0.9
        self.clear = 0.75 * self.clear + 0.25 * self.day_clear * (1 - variability * self.rnd.random())
        pv_eigen = KWP_EIGEN * 0.75 * max(0.0, sun(0.8)) ** 0.65 * self.clear
        pv_voll = KWP_VOLL * 0.75 * max(0.0, sun(-0.8)) ** 0.65 * self.clear

        h = local.hour + local.minute / 60
        self.jitter = 0.8 * self.jitter + 0.2 * (self.rnd.random() - 0.5) * 3
        load = 1.5 + self.jitter * 0.4
        if 5 <= h < 7 or 17 <= h < 19:
            load += 6 + self.rnd.random()  # Melken
        if 7 <= h < 9 or 19 <= h < 21:
            load += 3  # Milchkühlung
        if local.weekday() != 6 and 8 <= h < 17:
            load += 1 + 2 * self.rnd.random()  # Werkstatt, Fütterung
        if 5 <= local.month <= 9 and 10 <= h < 19:
            load += 1  # Lüftung im Sommer
        load = max(0.8, load) * LOAD_SCALE
        return pv_eigen, pv_voll, load


class Meters:
    """Zählerstände (echte kWh) beider Zähler; Leistung in W, + = Bezug, − = Einspeisung."""

    def __init__(self, raw_start):
        self.kwh = {z: {k: v * FACTOR[z] for k, v in vals.items()} for z, vals in raw_start.items()}
        self.power = {"z1": 0.0, "z2": 0.0}

    def advance(self, pv_eigen, pv_voll, load, seconds):
        hours = seconds / 3600
        net = load - pv_eigen
        self.kwh["z1"]["bezug_kwh"] += max(net, 0) * hours
        self.kwh["z1"]["einspeisung_kwh"] += max(-net, 0) * hours
        standby = 0.045 if pv_voll < 0.05 else 0.0
        self.kwh["z2"]["bezug_kwh"] += standby * hours
        self.kwh["z2"]["einspeisung_kwh"] += pv_voll * hours
        self.power = {"z1": net * 1000, "z2": (standby - pv_voll) * 1000}

    def raw(self, z):
        f = FACTOR[z]
        return {"bezug_kwh": round(self.kwh[z]["bezug_kwh"] / f, 4), "einspeisung_kwh": round(self.kwh[z]["einspeisung_kwh"] / f, 4), "leistung_w": round(self.power[z] / f)}


def vm_query(query):
    url = f"{VM_URL}/api/v1/query?" + urllib.parse.urlencode({"query": query})
    with urllib.request.urlopen(url, timeout=30) as r:
        return json.load(r)["data"]["result"]


def vm_write(lines):
    req = urllib.request.Request(f"{VM_URL}/write", data="\n".join(lines).encode(), method="POST")
    urllib.request.urlopen(req, timeout=120).read()


def line(z, raw, ts):
    f = FACTOR[z]
    fields = []
    for k, v in raw.items():
        fields.append(f"{k}_roh={v}")
        fields.append(f"{k}={v * f}")
    return f"strom,zaehler={z} {','.join(fields)} {int(ts * 1e9)}"


def import_history(farm, meters, end_ts):
    start_ts = (end_ts - HISTORY_DAYS * 86400) // 60 * 60
    rnd = random.Random(7)
    # Lücken: im Schnitt eine pro Monat, 1–9 Stunden lang
    gaps = []
    t = start_ts
    while t < end_ts:
        t += rnd.uniform(15, 45) * 86400
        gaps.append((t, t + rnd.uniform(1, 9) * 3600))
    spike_at = start_ts + 200 * 86400 + 3 * 3600
    print(f"Historie: {datetime.fromtimestamp(start_ts, TZ):%d.%m.%Y} bis jetzt, {len(gaps)} Lücken", flush=True)
    batch, written = [], 0
    ts = start_ts
    while ts < end_ts:
        pv_e, pv_v, load = farm.step(ts)
        meters.advance(pv_e, pv_v, load, 60)
        if not any(a <= ts < b for a, b in gaps):
            for z in ("z1", "z2"):
                raw = meters.raw(z)
                if rnd.random() < 0.0003:
                    raw["bezug_kwh"] = 0.0  # Lesefehler – Telegraf würde ihn verwerfen, hier landet er absichtlich in der DB
                if z == "z1" and spike_at <= ts < spike_at + 60:
                    raw["einspeisung_kwh"] *= 10  # einzelner Ausreißer nach oben
                batch.append(line(z, raw, ts))
        ts += 60
        if len(batch) >= 40000:
            vm_write(batch)
            written += len(batch)
            batch = []
            print(f"  … {datetime.fromtimestamp(ts, TZ):%d.%m.%Y} ({written} Zeilen)", flush=True)
    if batch:
        vm_write(batch)
        written += len(batch)
    print(f"Historie fertig: {written} Zeilen", flush=True)


def resume_meters():
    """Letzte Rohwerte aus der DB holen, damit live nahtlos weiterzählt."""
    res = vm_query('last_over_time({__name__=~"strom_(bezug|einspeisung)_kwh_roh"}[3650d]) keep_metric_names')
    raw = {"z1": dict(START_RAW["z1"]), "z2": dict(START_RAW["z2"])}
    for s in res:
        z = s["metric"].get("zaehler")
        name = s["metric"]["__name__"].removeprefix("strom_").removesuffix("_roh")
        if z in raw:
            raw[z][name] = float(s["value"][1])
    return Meters(raw)


def wait_for_vm():
    for _ in range(60):
        try:
            urllib.request.urlopen(f"{VM_URL}/health", timeout=5).read()
            return
        except OSError:
            time.sleep(2)
    sys.exit("VictoriaMetrics nicht erreichbar")


def live(farm, meters):
    client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id="hofwatt-simulator")
    client.username_pw_set(MQTT_USER, MQTT_PASSWORD)
    client.connect(MQTT_HOST, MQTT_PORT)
    client.loop_start()
    rnd = random.Random()
    pause_until = 0.0
    last = time.time()
    print(f"Live: sende alle 10 s an {MQTT_HOST}:{MQTT_PORT}", flush=True)
    while True:
        now = time.time()
        pv_e, pv_v, load = farm.step(now)
        meters.advance(pv_e, pv_v, load, now - last)
        last = now
        if now >= pause_until:
            if rnd.random() < 1 / 4000:
                pause_until = now + 15 * 60
                print("Störung: Lesekopf 15 Minuten offline", flush=True)
            else:
                stamp = datetime.fromtimestamp(now, TZ).strftime("%Y-%m-%dT%H:%M:%S")
                for z in ("z1", "z2"):
                    raw = meters.raw(z)
                    if rnd.random() < 1 / 1000:
                        raw["bezug_kwh"] = 0
                        print(f"Störung: 0-Wert von {z}", flush=True)
                    client.publish(f"tele/hofwatt_{z}/SENSOR", json.dumps({"Time": stamp, "SML": raw}))
        time.sleep(max(0.0, 10 - (time.time() - now)))


def main():
    wait_for_vm()
    farm = Farm()
    now = time.time()
    if vm_query("count(strom_bezug_kwh_roh)") or os.environ.get("SKIP_HISTORY"):
        print("Datenbank enthält schon Daten – keine Historie importiert", flush=True)
        meters = resume_meters()
    else:
        meters = Meters(START_RAW)
        import_history(farm, meters, int(now))
    if os.environ.get("HISTORY_ONLY"):
        return
    live(farm, meters)


if __name__ == "__main__":
    main()
