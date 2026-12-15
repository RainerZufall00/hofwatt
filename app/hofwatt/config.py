"""Einstellungen aus Umgebungsvariablen (siehe .env.example)."""

import json
import os
from bisect import bisect_right
from dataclasses import dataclass
from datetime import datetime

from .periods import TZ

METERS = ("z1", "z2")
COUNTERS = ("bezug_kwh", "einspeisung_kwh")


class ConfigError(ValueError):
    pass


@dataclass(frozen=True)
class Change:
    """Zähler- oder Wandlertausch um `since`. `old_factor` = Wandlerfaktor bis dahin (None: unverändert),
    `old` = Display-Stände des alten Zählers beim Ausbau, `new` = Display-Stände des neuen Zählers beim Einbau
    (leer: gleicher Zähler, nur die Wandler wurden getauscht)."""

    zaehler: str
    since: int
    old_factor: float | None
    old: dict[str, float]
    new: dict[str, float]


@dataclass(frozen=True)
class Calibration:
    """Rohwert (Display) → echter, durchgehender Zählerstand: echt = roh × Faktor + Versatz, abschnittsweise.

    Jeder Tausch beginnt einen neuen Abschnitt. Der letzte Abschnitt hat den aktuellen Faktor (HOFWATT_FAKTOR_Zx),
    frühere den beim Tausch angegebenen alten Faktor. Der Versatz ist im ersten Abschnitt 0 und danach so gewählt,
    dass der echte Zählerstand beim Tausch nahtlos weiterläuft.
    """

    since: tuple[int, ...]  # Beginn des 2., 3., … Abschnitts
    factor: tuple[float, ...]
    offset: tuple[float, ...]

    def _segment(self, ts: int) -> int:
        return bisect_right(self.since, ts)

    def factor_at(self, ts: int) -> float:
        return self.factor[self._segment(ts)]

    def real(self, ts: int, raw: float) -> float:
        i = self._segment(ts)
        return raw * self.factor[i] + self.offset[i]


@dataclass(frozen=True)
class Settings:
    vm_url: str
    factors: dict[str, float]  # aktueller Wandlerfaktor
    max_kw: float
    inverted_power: frozenset[str]
    changes: tuple[Change, ...]
    calibrations: dict[tuple[str, str], Calibration]
    price_ct: float
    feedin_ct: float
    battery_eur_kwh: float
    battery_fix_eur: float
    ageing_pct: float
    life_years: float
    opex_pct: float

    def factor_at(self, zaehler: str, ts: int) -> float:
        return self.calibrations[(zaehler, COUNTERS[0])].factor_at(ts)


def _calibration(current_factor: float, changes: list[Change], metric: str) -> Calibration:
    """`changes` aufsteigend nach Zeit, nur für einen Zähler."""
    factors = [current_factor]
    for ch in reversed(changes):  # Faktoren von hinten: vor jedem Tausch gilt dessen alter Faktor
        factors.insert(0, ch.old_factor or factors[0])
    offsets = [0.0]
    for k, ch in enumerate(changes, 1):
        old = ch.old[metric]
        new = ch.new.get(metric, old)
        # echter Stand beim Ausbau (alter Zähler) = echter Stand beim Einbau (neuer Zähler)
        offsets.append(old * factors[k - 1] + offsets[k - 1] - new * factors[k])
    return Calibration(tuple(ch.since for ch in changes), tuple(factors), tuple(offsets))


def _parse_changes(text: str) -> tuple[Change, ...]:
    out = []
    try:
        entries = json.loads(text or "[]")
    except json.JSONDecodeError as e:
        raise ConfigError(f"HOFWATT_ZAEHLERTAUSCH ist kein gültiges JSON: {e}") from e
    for n, c in enumerate(entries, 1):
        try:
            if c["zaehler"] not in METERS:
                raise ValueError(f"zaehler muss z1 oder z2 sein, nicht {c['zaehler']!r}")
            since = datetime.fromisoformat(c["ab"])
            if since.tzinfo is None:
                since = since.replace(tzinfo=TZ)
            old = {m: float(c["alt"][m]) for m in COUNTERS}
            new = {m: float(c["neu"][m]) for m in COUNTERS} if c.get("neu") is not None else {}
            factor = float(c["faktor_alt"]) if c.get("faktor_alt") is not None else None
            if not new and factor is None:
                raise ValueError("weder 'neu' (Zählertausch) noch 'faktor_alt' (Wandlertausch) angegeben")
            if factor is not None and factor <= 0:
                raise ValueError("faktor_alt muss größer als 0 sein")
        except (KeyError, TypeError, ValueError) as e:
            detail = f"Angabe {e} fehlt" if isinstance(e, KeyError) else str(e)
            raise ConfigError(f"HOFWATT_ZAEHLERTAUSCH, Eintrag {n}: {detail} (Aufbau siehe .env.example)") from e
        out.append(Change(c["zaehler"], int(since.timestamp()), factor, old, new))
    return tuple(sorted(out, key=lambda ch: ch.since))


def load_settings(env=os.environ) -> Settings:
    factors = {"z1": float(env.get("HOFWATT_FAKTOR_Z1", "50")), "z2": float(env.get("HOFWATT_FAKTOR_Z2", "50"))}
    changes = _parse_changes(env.get("HOFWATT_ZAEHLERTAUSCH", ""))
    return Settings(
        vm_url=env.get("VM_URL", "http://localhost:8428").rstrip("/"),
        factors=factors,
        max_kw=float(env.get("HOFWATT_MAX_KW", "200")),
        inverted_power=frozenset(z.strip() for z in env.get("HOFWATT_LEISTUNG_INVERTIERT", "").split(",") if z.strip()),
        changes=changes,
        calibrations={
            (z, m): _calibration(factors[z], [ch for ch in changes if ch.zaehler == z], m) for z in METERS for m in COUNTERS
        },
        price_ct=float(env.get("HOFWATT_STROMPREIS_CT", "28")),
        feedin_ct=float(env.get("HOFWATT_EINSPEISEVERGUETUNG_CT", "7.5")),
        battery_eur_kwh=float(env.get("HOFWATT_AKKUPREIS_EUR_KWH", "450")),
        battery_fix_eur=float(env.get("HOFWATT_AKKU_FIXKOSTEN_EUR", "4000")),
        ageing_pct=float(env.get("HOFWATT_AKKU_ALTERUNG_PROZENT", "2")),
        life_years=float(env.get("HOFWATT_AKKU_LEBENSDAUER_JAHRE", "15")),
        opex_pct=float(env.get("HOFWATT_AKKU_LAUFENDE_KOSTEN_PROZENT", "0.5")),
    )
