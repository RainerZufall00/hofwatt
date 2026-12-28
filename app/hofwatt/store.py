"""Einstellungen, die in der App geändert werden (Seite „Einstellungen“, mit PIN).

Gespeichert als JSON im Datenordner (HOFWATT_EINSTELLUNGEN, im Container /data/einstellungen.json), gesichert vom
nächtlichen Backup. Fehlt die Datei, gelten die Vorgaben unten. Wandlerfaktor, Vorzeichen, Ports und Passwörter bleiben
in der Docker-Konfiguration, weil Telegraf sie braucht.
"""

import json
import math
import os
import shutil
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator, model_validator

from .periods import TZ

DEFAULT_PATH = "/data/einstellungen.json"


class _Model(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Tarife(_Model):
    strompreis_ct: float = Field(28, gt=0, le=200)
    einspeiseverguetung_ct: float = Field(7.5, ge=0, le=100)  # nur, solange keine PV-Anlage an Zähler 1 eingetragen ist
    nach_eeg_ct: float = Field(4, ge=0, le=100)


class Anlage(_Model):
    name: str = Field(min_length=1, max_length=60)
    zaehler: Literal["z1", "z2"] = "z1"
    kwp: float = Field(gt=0, le=10000)
    verguetung_ct: float = Field(ge=0, le=100)
    inbetriebnahme: date
    eeg_ende: date | None = None  # leer: 31.12. des 20. Jahres nach der Inbetriebnahme (§ 25 EEG)

    @field_validator("name")
    @classmethod
    def _strip(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("darf nicht leer sein")
        return v.strip()

    @field_validator("eeg_ende")
    @classmethod
    def _after_start(cls, v: date | None, info) -> date | None:
        start = info.data.get("inbetriebnahme")
        if v and start and v <= start:
            raise ValueError("muss nach der Inbetriebnahme liegen")
        return v

    @property
    def ende(self) -> date:
        return self.eeg_ende or date(min(self.inbetriebnahme.year + 20, 9999), 12, 31)


class Akku(_Model):
    preis_eur_kwh: float = Field(450, ge=0, le=5000)
    fixkosten_eur: float = Field(4000, ge=0, le=1_000_000)
    wirkungsgrad_prozent: float = Field(88, ge=50, le=100)
    alterung_prozent: float = Field(2, ge=0, le=10)
    lebensdauer_jahre: int = Field(15, ge=5, le=30)
    laufende_kosten_prozent: float = Field(0.5, ge=0, le=10)


class Stand(_Model):
    bezug_kwh: float = Field(ge=0)
    einspeisung_kwh: float = Field(ge=0)


class Tausch(_Model):
    """Zähler- oder Wandlertausch. Stände = Display-Werte (ohne Faktor) aus dem Wechselprotokoll."""

    zaehler: Literal["z1", "z2"]
    ab: datetime  # Ortszeit ohne Zeitzone
    alt: Stand
    neu: Stand | None = None  # nur bei Zählertausch
    faktor_alt: float | None = Field(None, gt=0, le=100000)  # nur wenn sich der Wandlerfaktor geändert hat

    @field_validator("ab")
    @classmethod
    def _local(cls, v: datetime) -> datetime:
        if v.tzinfo is not None:
            v = v.astimezone(TZ).replace(tzinfo=None)
        return v.replace(second=0, microsecond=0)

    @model_validator(mode="after")
    def _check(self):
        if self.neu is None and self.faktor_alt is None:
            raise ValueError("Stände des neuen Zählers (Zählertausch) oder den alten Faktor (Wandlertausch) angeben")
        return self

    @property
    def since(self) -> int:
        return int(self.ab.replace(tzinfo=TZ).timestamp())


class Einstellungen(_Model):
    aktive_zaehler: Literal["beide", "z1", "z2"] = "beide"  # abgeschaltet: wird nirgends mitgerechnet, Messwerte bleiben gespeichert
    tarife: Tarife = Tarife()
    anlagen: list[Anlage] = []
    akku: Akku = Akku()
    zaehlertausch: list[Tausch] = []

    @model_validator(mode="after")
    def _unique(self):
        seen = set()
        for t in self.zaehlertausch:
            if (t.zaehler, t.ab) in seen:
                raise ValueError(f"Zwei Einträge für {t.zaehler} zum selben Zeitpunkt ({t.ab:%d.%m.%Y %H:%M})")
            seen.add((t.zaehler, t.ab))
        self.zaehlertausch.sort(key=lambda t: t.ab)
        return self


# ---------- Fehlermeldungen auf Deutsch ----------

LABELS = {
    "aktive_zaehler": "Zähler in Betrieb",
    "tarife": "Strompreise", "strompreis_ct": "Strompreis", "einspeiseverguetung_ct": "Einspeisevergütung",
    "nach_eeg_ct": "Vergütung nach EEG-Ende",
    "anlagen": "PV-Anlage", "name": "Name", "kwp": "Leistung", "verguetung_ct": "Vergütung",
    "inbetriebnahme": "Inbetriebnahme", "eeg_ende": "EEG-Vergütung bis",
    "akku": "Akku", "preis_eur_kwh": "Preis je kWh", "fixkosten_eur": "Fixkosten", "wirkungsgrad_prozent": "Wirkungsgrad",
    "alterung_prozent": "Alterung", "lebensdauer_jahre": "Lebensdauer", "laufende_kosten_prozent": "Laufende Kosten",
    "zaehlertausch": "Zählertausch", "zaehler": "Zähler", "ab": "Zeitpunkt", "alt": "alter Zähler", "neu": "neuer Zähler",
    "bezug_kwh": "Bezug", "einspeisung_kwh": "Einspeisung", "faktor_alt": "Faktor vorher",
}


def _num(v) -> str:
    return f"{v:g}".replace(".", ",")


def _message(err: dict) -> str:
    t, ctx = err["type"], err.get("ctx", {})
    if t == "missing" or (t in ("float_type", "int_type", "date_type", "datetime_type", "string_type") and err.get("input") is None):
        return "fehlt"
    if t == "greater_than":
        return f"muss größer als {_num(ctx['gt'])} sein"
    if t == "greater_than_equal":
        return f"darf nicht kleiner als {_num(ctx['ge'])} sein"
    if t == "less_than_equal":
        return f"darf höchstens {_num(ctx['le'])} sein"
    if t in ("float_parsing", "float_type", "int_parsing", "int_type", "int_from_float"):
        return "ist keine ganze Zahl" if t.startswith("int") else "ist keine Zahl"
    if t.startswith("date") or t.startswith("datetime"):
        return "ist kein gültiges Datum"
    if t == "string_too_short":
        return "darf nicht leer sein"
    if t == "string_too_long":
        return f"ist zu lang (höchstens {ctx['max_length']} Zeichen)"
    if t == "literal_error":
        return f"muss {ctx['expected'].replace(chr(39), '').replace(' or ', ' oder ')} sein"
    if t == "extra_forbidden":
        return "unbekannte Angabe"
    if t == "value_error":
        return str(ctx.get("error", err["msg"]))
    return err["msg"]


def german_errors(e: ValidationError) -> list[dict]:
    """[{"loc": "anlagen.0.kwp", "feld": "PV-Anlage 1 › Leistung", "text": "muss größer als 0 sein"}, …]"""
    out = []
    for err in e.errors():
        loc = [p for p in err["loc"] if not (isinstance(p, str) and ("[" in p or p.startswith("function-")))]
        parts = []
        for i, p in enumerate(loc):
            if isinstance(p, int):
                parts[-1] = f"{parts[-1]} {p + 1}" if parts else str(p + 1)
            else:
                parts.append(LABELS.get(p, p))
        out.append({"loc": ".".join(map(str, loc)), "feld": " › ".join(parts), "text": _message(err)})
    return out


class SettingsError(ValueError):
    def __init__(self, errors: list[dict]):
        self.errors = errors
        super().__init__("; ".join(f"{e['feld']}: {e['text']}" if e["feld"] else e["text"] for e in errors))


def parse(data) -> Einstellungen:
    try:
        return Einstellungen.model_validate(data)
    except ValidationError as e:
        raise SettingsError(german_errors(e)) from e


def check_for_save(e: Einstellungen, now: int) -> None:
    """Zusätzliche Prüfung beim Speichern: fast immer Tippfehler. Nicht in den Modellen, damit eine schon gespeicherte
    Datei lesbar bleibt und die App startet."""
    limit = datetime.fromtimestamp(now, TZ).replace(tzinfo=None) + timedelta(days=1)
    errors = []

    def error(loc: str, feld: str, text: str) -> None:
        errors.append({"loc": loc, "feld": feld, "text": text})

    for i, a in enumerate(e.anlagen):
        if not 1980 <= a.inbetriebnahme.year <= limit.year + 10:
            error(f"anlagen.{i}.inbetriebnahme", f"PV-Anlage {i + 1} › Inbetriebnahme", "ist kein sinnvolles Jahr")
    for i, t in enumerate(e.zaehlertausch):
        if t.ab > limit:
            error(f"zaehlertausch.{i}.ab", f"Zählertausch {i + 1} › Zeitpunkt", "liegt in der Zukunft")
        elif t.ab.year < 2000:
            error(f"zaehlertausch.{i}.ab", f"Zählertausch {i + 1} › Zeitpunkt", "ist kein sinnvolles Jahr")
        for teil in ("alt", "neu"):
            for feld, wert in (getattr(t, teil) or ()):
                if not math.isfinite(wert):
                    error(f"zaehlertausch.{i}.{teil}.{feld}", f"Zählertausch {i + 1} › {LABELS[teil]} › {LABELS[feld]}", "ist keine Zahl")
    if errors:
        raise SettingsError(errors)


# ---------- Datei ----------

def path_from(env=os.environ) -> Path:
    return Path(env.get("HOFWATT_EINSTELLUNGEN", DEFAULT_PATH))


def load(path: Path) -> Einstellungen:
    if not path.exists():
        return Einstellungen()
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as e:
        raise SettingsError([{"loc": "", "feld": "", "text": f"{path} ist kein gültiges JSON: {e}"}]) from e
    return parse(data)


def save(path: Path, e: Einstellungen) -> None:
    """Atomar schreiben; die vorige Fassung bleibt als .bak daneben liegen."""
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(json.dumps(e.model_dump(mode="json"), ensure_ascii=False, indent=2) + "\n")
        f.flush()
        os.fsync(f.fileno())
    if path.exists():
        shutil.copy2(path, path.with_suffix(".bak"))
    os.replace(tmp, path)
