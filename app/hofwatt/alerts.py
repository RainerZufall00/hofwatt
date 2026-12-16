"""Auffälligkeiten erkennen: Ausfall der Volleinspeisung, weniger Ertrag als sonst, steigende Grundlast.

Grundlage sind Stundenwerte der letzten Wochen, nur gemessene Stunden (geschätzte aus Lücken zählen nicht). Verglichen
wird immer mit dem eigenen Verlauf der vier Wochen davor – so passen sich die Schwellen an Jahreszeit und Hof an.
Wetterdaten gibt es nicht; deshalb dient die jeweils andere Anlage als „Sonnenmesser“: Beide stehen unter derselben Sonne.
"""

from collections import defaultdict
from dataclasses import dataclass
from datetime import date, timedelta
from statistics import median

MIN_DAYS = 28  # erst ab so vielen Tagen Messdaten wird überhaupt geprüft
WINDOW_DAYS = 35  # gelesen werden die letzten 35 Tage: 28 als Vergleich, 7 als „jetzt“
RECENT_DAYS = 7
MIDDAY = range(10, 15)  # 10–15 Uhr: viel Sonne, Verbrauch einigermaßen gleichmäßig
NIGHT = range(0, 4)  # 0–4 Uhr: Bezug = Verbrauch
RATIO_LOW = 0.75  # Volleinspeisung : Überschuss mittags unter 75 % des Üblichen (z. B. 1 von 4 Wechselrichtern aus)
SURPLUS_LOW = 0.6  # Überschuss an Zähler 1 unter 60 % des Üblichen – großzügiger, weil auch der Verbrauch schwankt
LOAD_FACTOR, LOAD_KW = 1.25, 0.4  # Grundlast mind. 25 % und 0,4 kW (≈ 3.500 kWh im Jahr) über dem Üblichen


@dataclass
class Hour:
    start: int
    day: date
    hour: int  # Ortszeit
    z1_bezug: float | None  # None = nicht gemessen (Lücke)
    z1_ueber: float | None
    z2_bezug: float | None
    z2_voll: float | None


def _num(v: float, d: int = 1) -> str:
    return f"{v:,.{d}f}".replace(",", "X").replace(".", ",").replace("X", ".")


def _day_word(d: date, today: date) -> str:
    return "heute" if d == today else "gestern" if d == today - timedelta(days=1) else f"am {d:%d.%m.}"


def _p95(xs: list[float]) -> float:
    xs = sorted(x for x in xs if x > 0)
    return xs[int(0.95 * (len(xs) - 1))] if xs else 0.0


def _days(hours: list[Hour]) -> dict[date, dict]:
    """Je Tag: Mittag (nur vollständig gemessen), Nacht, ganzer Tag."""
    by_day: dict[date, list[Hour]] = defaultdict(list)
    for h in hours:
        by_day[h.day].append(h)
    out = {}
    for d, hs in by_day.items():
        mid = [h for h in hs if h.hour in MIDDAY]
        night = [h for h in hs if h.hour in NIGHT]
        info = {}
        if len(mid) >= len(MIDDAY) and all(h.z1_ueber is not None and h.z2_voll is not None for h in mid):
            info["mid_z1"] = sum(h.z1_ueber for h in mid)
            info["mid_z2"] = sum(h.z2_voll for h in mid)
        if len(night) >= len(NIGHT) and all(h.z1_bezug is not None and h.z2_bezug is not None for h in night):
            info["night_kw"] = sum(h.z1_bezug + h.z2_bezug for h in night) / len(night)
        if len(hs) >= 23 and all(h.z2_voll is not None for h in hs):
            info["z2_day"] = sum(h.z2_voll for h in hs)
        out[d] = info
    return out


def find(hours: list[Hour], today: date, last_night: date, price_ct: float) -> list[dict]:
    """`last_night`: Tag der letzten vollständigen Nacht (0–4 Uhr). Rückgabe: [{id, since, title, text}]."""
    out: list[dict] = []
    split = today - timedelta(days=RECENT_DAYS)
    base_hours = [h for h in hours if h.day < split]
    days = _days(hours)
    base = {d: v for d, v in days.items() if d < split}
    recent = {d: v for d, v in days.items() if d >= split}

    # 1) Volleinspeisung den ganzen gestrigen Tag fast ohne Ertrag (greift auch im Winter ohne Überschuss an Zähler 1)
    yesterday = today - timedelta(days=1)
    typical = median([v["z2_day"] for v in base.values() if "z2_day" in v] or [0])
    y = days.get(yesterday, {}).get("z2_day")
    if y is not None and typical >= 5 and y < 0.03 * typical:
        out.append({
            "id": "z2_aus", "since": min(h.start for h in hours if h.day == yesterday),
            "title": "Volleinspeisung hat gestern kaum etwas geliefert",
            "text": f"Gestern kamen von der Volleinspeisung nur {_num(y)} kWh, üblich sind zurzeit etwa {_num(typical, 0)} kWh. "
                    + ("Liegt Schnee auf den Modulen? Sonst " if yesterday.month in (11, 12, 1, 2, 3) else "")
                    + "Wechselrichter der Volleinspeisung prüfen.",
        })

    # 2) Volleinspeisung liefert nichts, obwohl an Zähler 1 die Sonne für Überschuss sorgt (mind. 2 Stunden am Stück)
    sun_z1 = _p95([h.z1_ueber for h in base_hours if h.z1_ueber is not None])
    top_z2 = _p95([h.z2_voll for h in base_hours if h.z2_voll is not None])
    run: list[Hour] = []
    found: list[Hour] = []
    for h in hours[-24:] if not out else []:
        dead = (h.z1_ueber is not None and h.z2_voll is not None and sun_z1 > 0 and top_z2 > 0
                and h.z1_ueber >= 0.15 * sun_z1 and h.z2_voll <= 0.02 * top_z2)
        run = run + [h] if dead else []
        if len(run) >= 2:
            found = list(run)
    if found:
        out.append({
            "id": "z2_aus", "since": found[0].start,
            "title": "Volleinspeisung liefert nichts",
            "text": f"{_day_word(found[0].day, today).capitalize()} von {found[0].hour} bis {found[-1].hour + 1} Uhr hat die "
                    "Volleinspeisung (Zähler 2) keinen Strom geliefert, obwohl an Zähler 1 Überschuss eingespeist wurde – "
                    "die Sonne schien also. Wechselrichter der Volleinspeisung prüfen.",
        })

    # 3) Verhältnis Volleinspeisung : Überschuss mittags – fällt eine Seite deutlich ab, ist dort vermutlich etwas ausgefallen
    best = max([v["mid_z1"] for v in days.values() if "mid_z1" in v] or [0])
    ok = lambda v: "mid_z1" in v and best > 0 and v["mid_z1"] >= 0.2 * best  # noqa: E731 – genug Sonne für einen Vergleich
    base_r = [v["mid_z2"] / v["mid_z1"] for v in base.values() if ok(v)]
    rec_all = sorted((d, v["mid_z2"] / v["mid_z1"]) for d, v in recent.items() if ok(v))
    rec = rec_all[-3:]
    if not any(a["id"] == "z2_aus" for a in out) and len(base_r) >= 8 and len(rec) >= 3 and median(base_r) > 0:
        b = median(base_r)
        rel = median(r for _, r in rec) / b
        # Beginn: der früheste Tag, ab dem alle vergleichbaren Tage in dieselbe Richtung abweichen
        off = (lambda r: r / b < RATIO_LOW) if rel < 1 else (lambda r: r / b > 1 / SURPLUS_LOW)
        first = rec[0][0]
        for d, r in reversed(rec_all):
            if not off(r):
                break
            first = d
        rec[0] = (first, rec[0][1])
        since = min(h.start for h in hours if h.day == first)
        if rel < RATIO_LOW:
            out.append({
                "id": "z2_weniger", "since": since,
                "title": "Volleinspeisung liefert weniger als sonst",
                "text": f"Seit {rec[0][0]:%d.%m.} liefert die Volleinspeisung mittags rund {_num((1 - rel) * 100, 0)} % weniger "
                        "als sonst bei vergleichbarer Sonne. Möglicherweise ist ein Wechselrichter oder ein Strang ausgefallen.",
            })
        elif rel > 1 / SURPLUS_LOW:
            out.append({
                "id": "z1_weniger", "since": since,
                "title": "Weniger Überschuss als sonst",
                "text": f"Seit {rec[0][0]:%d.%m.} speist Zähler 1 mittags rund {_num((1 - 1 / rel) * 100, 0)} % weniger Überschuss ein "
                        "als sonst bei vergleichbarer Sonne. Entweder liefert die Eigenverbrauchsanlage weniger "
                        "(Wechselrichter prüfen) oder der Hof verbraucht mittags mehr als üblich.",
            })

    # 4) Grundlast nachts: über eine Woche gestiegen, oder letzte Nacht ein krasser Ausreißer
    base_n = [v["night_kw"] for v in base.values() if "night_kw" in v]
    rec_n = [v["night_kw"] for v in recent.values() if "night_kw" in v]
    if len(base_n) >= 14:
        b = median(base_n)
        last = days.get(last_night, {}).get("night_kw")
        if len(rec_n) >= 5 and median(rec_n) >= LOAD_FACTOR * b and median(rec_n) - b >= LOAD_KW:
            r = median(rec_n)
            kwh = (r - b) * 8760
            first_high = min(d for d, v in recent.items() if v.get("night_kw", 0) >= LOAD_FACTOR * b)
            out.append({
                "id": "grundlast", "since": min(h.start for h in hours if h.day == first_high),
                "title": "Grundlast nachts gestiegen",
                "text": f"Nachts braucht der Hof in den letzten Tagen {_num(r)} kW, in den Wochen davor waren es {_num(b)} kW. "
                        f"Bleibt das so, sind das rund {_num(kwh, 0)} kWh oder {_num(kwh * price_ct / 100, 0)} € mehr im Jahr. "
                        "Läuft etwas durch, das nachts aus sein sollte – Pumpe, Kühlung, Lüftung, Frostschutzheizung, Licht?",
            })
        elif last is not None and last >= max(2 * b, b + 1.5):
            out.append({
                "id": "grundlast_nacht", "since": min(h.start for h in hours if h.day == last_night),
                "title": "Ungewöhnlich hoher Verbrauch in der Nacht",
                "text": f"{'Letzte Nacht' if last_night >= today - timedelta(days=1) else f'In der Nacht zum {last_night:%d.%m.}'} "
                        f"hat der Hof zwischen 0 und 4 Uhr {_num(last)} kW gebraucht, üblich sind {_num(b)} kW. "
                        "Läuft etwas, das nachts aus sein sollte?",
            })
    return out
