"""Einstellungen: feste Technik aus Umgebungsvariablen (Docker-Konfiguration), alles Übrige aus der Datei der Einstellungsseite (store)."""

import os
from bisect import bisect_right
from dataclasses import dataclass, replace
from pathlib import Path

from . import store
from .store import Einstellungen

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
    calibrations: dict[tuple[str, str], Calibration]
    editable: Einstellungen  # Tarife, PV-Anlagen, Akku-Vorgaben, Zählertausch (Seite „Einstellungen“)
    settings_path: Path
    pin: str  # leer: Einstellungen nur ansehen

    @property
    def active(self) -> tuple[str, ...]:
        """Zähler in Betrieb (Seite „Einstellungen“)."""
        chosen = self.editable.aktive_zaehler
        return METERS if chosen == "beide" else (chosen,)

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


def _changes(editable: Einstellungen) -> list[Change]:
    return [
        Change(t.zaehler, t.since, t.faktor_alt, t.alt.model_dump(), t.neu.model_dump() if t.neu else {})
        for t in sorted(editable.zaehlertausch, key=lambda t: t.since)
    ]


def _number(env, name: str, default: str) -> float:
    try:
        return float(env.get(name) or default)
    except ValueError:
        raise ConfigError(f"{name} in der Docker-Konfiguration ist keine Zahl: {env.get(name)!r}") from None


PLACEHOLDER = "bitte-aendern"


def _pin(env) -> str:
    """Die Vorlage ist öffentlich: Steht dort noch der Platzhalter, gilt die PIN als nicht gesetzt (nur ansehen)."""
    pin = env.get("HOFWATT_EINSTELLUNGEN_PIN", "").strip()
    return "" if pin.lower().startswith(PLACEHOLDER) else pin


def load_settings(env=os.environ, editable: Einstellungen | None = None) -> Settings:
    """`editable` None: aus der Datei lesen (fehlt sie, gelten die Vorgaben)."""
    path = store.path_from(env)
    if editable is None:
        try:
            editable = store.load(path)
        except store.SettingsError as e:
            raise ConfigError(f"{path} ist fehlerhaft – {e}. Vorige Fassung: {path.with_suffix('.bak')}") from e
    factors = {z: _number(env, f"HOFWATT_FAKTOR_{z.upper()}", "50") for z in METERS}
    for z, f in factors.items():
        if f <= 0:
            raise ConfigError(f"HOFWATT_FAKTOR_{z.upper()} muss größer als 0 sein")
    fixed = Settings(
        vm_url=env.get("VM_URL", "http://localhost:8428").rstrip("/"),
        factors=factors,
        max_kw=_number(env, "HOFWATT_MAX_KW", "200"),
        inverted_power=frozenset(z.strip() for z in env.get("HOFWATT_LEISTUNG_INVERTIERT", "").split(",") if z.strip()),
        calibrations={},
        editable=editable,
        settings_path=path,
        pin=_pin(env),
    )
    return with_editable(fixed, editable)


def with_editable(settings: Settings, editable: Einstellungen) -> Settings:
    """Gleiche Technik (Docker-Konfiguration), neue Einstellungen – Kalibrierung neu berechnet."""
    changes = _changes(editable)
    calibrations = {
        (z, m): _calibration(settings.factors[z], [ch for ch in changes if ch.zaehler == z], m) for z in METERS for m in COUNTERS
    }
    return replace(settings, editable=editable, calibrations=calibrations)
