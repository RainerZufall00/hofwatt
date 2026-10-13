"""Einstellungen aus Umgebungsvariablen (siehe .env.example)."""

import json
import os
from dataclasses import dataclass
from datetime import datetime


@dataclass(frozen=True)
class MeterSwap:
    zaehler: str
    metric: str  # "bezug_kwh" | "einspeisung_kwh"
    since: int  # Unix-Zeit
    offset: float  # wird ab `since` auf den Zählerstand addiert


@dataclass(frozen=True)
class Settings:
    vm_url: str
    factors: dict[str, float]
    max_kw: float
    inverted_power: frozenset[str]
    swaps: tuple[MeterSwap, ...]
    price_ct: float
    feedin_ct: float
    battery_eur_kwh: float


def load_settings(env=os.environ) -> Settings:
    swaps = tuple(
        MeterSwap(s["zaehler"], s["metrik"], int(datetime.fromisoformat(s["ab"]).timestamp()), float(s["offset"]))
        for s in json.loads(env.get("HOFWATT_ZAEHLERTAUSCH") or "[]")
    )
    return Settings(
        vm_url=env.get("VM_URL", "http://localhost:8428").rstrip("/"),
        factors={"z1": float(env.get("HOFWATT_FAKTOR_Z1", "50")), "z2": float(env.get("HOFWATT_FAKTOR_Z2", "50"))},
        max_kw=float(env.get("HOFWATT_MAX_KW", "200")),
        inverted_power=frozenset(z.strip() for z in env.get("HOFWATT_LEISTUNG_INVERTIERT", "").split(",") if z.strip()),
        swaps=swaps,
        price_ct=float(env.get("HOFWATT_STROMPREIS_CT", "28")),
        feedin_ct=float(env.get("HOFWATT_EINSPEISEVERGUETUNG_CT", "7.5")),
        battery_eur_kwh=float(env.get("HOFWATT_AKKUPREIS_EUR_KWH", "450")),
    )
