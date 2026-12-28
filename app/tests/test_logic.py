import asyncio
import bisect
import json
import re
from datetime import date, datetime

import pytest

from fastapi.testclient import TestClient

from hofwatt import main, store
from hofwatt.config import ConfigError, load_settings, with_editable
from hofwatt.periods import TZ, period, same_span_end, shift, ts_of
from hofwatt.series import clean
from hofwatt.service import Service


# ---------- Zeiträume ----------

def test_dst_days_have_23_and_25_hours():
    assert len(period("day", date(2026, 3, 29)).buckets) == 23
    autumn = period("day", date(2026, 10, 25)).buckets
    assert len(autumn) == 25
    assert autumn[2].label == "02:00 – 03:00 Uhr (Sommerzeit)"
    assert autumn[3].label == "02:00 – 03:00 Uhr (Winterzeit)"
    assert autumn[1].label == "01:00 – 02:00 Uhr"


def test_period_labels():
    assert period("day", date(2026, 10, 13), today=date(2026, 10, 13)).label == "Heute · Dienstag, 13. Oktober 2026"
    assert period("day", date(2026, 10, 12), today=date(2026, 10, 13)).label == "Gestern · Montag, 12. Oktober 2026"
    assert period("week", date(2026, 10, 14)).label == "KW 42 · 12.10. – 18.10.2026"
    assert period("week", date(2026, 10, 14)).label_short == "KW 42 · 12.10.–18.10.26"
    assert period("day", date(2026, 10, 13), today=date(2026, 10, 13)).label_short == "Heute · Di, 13.10."
    assert period("day", date(2025, 10, 13), today=date(2026, 10, 13)).label_short == "Mo, 13.10.2025"
    assert period("month", date(2026, 2, 10)).label == "Februar 2026"
    assert len(period("month", date(2028, 2, 10)).buckets) == 29
    assert period("year", date(2026, 5, 5)).label == "Jahr 2026"


def test_month_boundaries_are_local_midnight():
    p = period("month", date(2026, 3, 15))
    assert datetime.fromtimestamp(p.start, TZ) == datetime(2026, 3, 1, tzinfo=TZ)
    assert datetime.fromtimestamp(p.end, TZ) == datetime(2026, 4, 1, tzinfo=TZ)


def test_same_span_end():
    now = int(datetime(2026, 3, 31, 11, 42, tzinfo=TZ).timestamp())
    prev = period("month", shift("month", date(2026, 3, 31), -1))
    # 31. März → Vormonat hat nur 28 Tage: Vergleich bis 28. Februar 11:42
    assert datetime.fromtimestamp(same_span_end("month", prev, now), TZ) == datetime(2026, 2, 28, 11, 42, tzinfo=TZ)
    prev_day = period("day", date(2026, 3, 30))
    assert datetime.fromtimestamp(same_span_end("day", prev_day, now), TZ) == datetime(2026, 3, 30, 11, 42, tzinfo=TZ)


# ---------- Bereinigung ----------

T = [i * 3600 for i in range(8)]


def test_clean_drops_zero_and_interpolates():
    c = clean(T, {0: 100, 3600: 110, 7200: 0, 10800: 130}, max_kw=200)
    assert c.at(7200) == (120, True)
    assert c.delta(0, 10800) == (30, False)  # beide Grenzen gemessen → exakt
    assert c.delta(3600, 7200) == (10, True)


def test_clean_ignores_decrease_and_spike():
    c = clean(T[:5], {0: 100, 3600: 90, 7200: 9000, 10800: 130, 14400: 140}, max_kw=200)
    assert c.at(3600)[0] == 110 and c.at(7200)[0] == 120
    assert c.delta(0, 14400)[0] == 40


def test_clean_rejects_spike_as_first_value():
    c = clean(T[:4], {0: 9000, 3600: 110, 7200: 120, 10800: 130}, max_kw=200)
    assert c.at(0) == (None, False)
    assert c.at(3600)[0] == 110


def test_clean_leading_and_trailing_unknown():
    c = clean(T[:5], {3600: 110, 7200: 120}, max_kw=200)
    assert c.at(0)[0] is None and c.at(14400)[0] is None
    # Datenbeginn bzw. -ende innerhalb des Zeitraums: es zählt der vorhandene Teil
    assert c.delta(0, 7200)[0] == 10
    assert c.delta(0, 14400)[0] == 10
    assert c.delta(10800, 14400)[0] is None


def test_clean_small_upward_spike_does_not_block_following_values():
    # 5-Minuten-Raster, 2 kW: ein Ausreißer von +15 kWh liegt unter max_kw × 5 Min und darf trotzdem nicht übernommen werden
    times = [i * 300 for i in range(100)]
    raw = {t: 1000 + 2 * t / 3600 for t in times}
    raw[times[10]] += 15
    raw[times[40]] += 15
    raw[times[41]] += 15  # zwei Ausreißer hintereinander
    c = clean(times, raw, max_kw=200)
    assert c.at(times[10])[1] and not c.at(times[11])[1]
    assert c.at(times[40])[1] and c.at(times[41])[1] and not c.at(times[42])[1]
    assert abs(c.delta(times[9], times[10])[0] - 2 / 12) < 1e-6


# ---------- Auswertung mit Fake-Datenbank ----------

class FakeVM:
    """Liefert last_over_time-Semantik aus Minutenwerten (Rohwerte, Metriknamen mit _roh)."""

    def __init__(self, samples):
        self.samples = samples  # {(zaehler, name): [(ts, wert), ...]} aufsteigend
        self.open = False

    async def delete_unprotected(self):
        return self.open

    @staticmethod
    def _last_row(rows, t0, t1):
        i = bisect.bisect_right(rows, (t1, float("inf"))) - 1
        return rows[i] if i >= 0 and rows[i][0] > t0 else None

    def _last(self, rows, t0, t1):
        row = self._last_row(rows, t0, t1)
        return row and row[1]

    async def range(self, query, start, end, step):
        out = []
        for (z, name), rows in self.samples.items():
            vals = {t: v for t in range(start, end + 1, step) if (v := self._last(rows, t - step, t)) is not None}
            out.append(({"__name__": f"strom_{name}_roh", "zaehler": z}, vals))
        return out

    async def instant(self, query, ts=None):
        if query.startswith("min(tfirst_over_time"):
            return [({}, min(rows[0][0] for rows in self.samples.values()))]
        if "leistung" in query:
            return [({"__name__": "strom_leistung_w_roh", "zaehler": z}, -100.0) for z in ("z1", "z2")]
        m = re.search(r"\[(\d+)([smd])\]", query)
        window = int(m.group(1)) * {"s": 1, "m": 60, "d": 86400}[m.group(2)]
        out = []
        for (z, name), rows in self.samples.items():
            if query.startswith("min_over"):
                values = [v for t, v in rows if ts - window < t <= ts]
                row = (ts, min(values)) if values else None
            elif query.startswith(("tfirst", "first")):  # erster Wert im Fenster
                i = bisect.bisect_right(rows, (ts - window, float("inf")))
                row = rows[i] if i < len(rows) and rows[i][0] <= ts else None
            else:
                row = self._last_row(rows, ts - window, ts)
            if row:
                out.append(({"__name__": f"strom_{name}_roh", "zaehler": z}, row[0] if query.startswith("t") else row[1]))
        return out


def make_samples(start, end, kw_einsp=10.0, kw_bezug=2.0, gap=None, zero_at=None):
    s = {k: [] for k in [("z1", "bezug_kwh"), ("z1", "einspeisung_kwh"), ("z2", "bezug_kwh"), ("z2", "einspeisung_kwh")]}
    for t in range(start, end, 60):
        if gap and gap[0] <= t < gap[1]:
            continue
        h = (t - start) / 3600
        s[("z1", "bezug_kwh")].append((t, 1000 + kw_bezug * h))
        s[("z1", "einspeisung_kwh")].append((t, 0 if t == zero_at else 5000 + kw_einsp * h))
        s[("z2", "bezug_kwh")].append((t, 10.0))
        s[("z2", "einspeisung_kwh")].append((t, 8000 + kw_einsp * h))
    return s


FACTOR_1 = {"HOFWATT_FAKTOR_Z1": "1", "HOFWATT_FAKTOR_Z2": "1"}  # Rohwert = echter Wert, damit die Zahlen lesbar bleiben


def service_at(samples, now_dt, changes=(), **env):
    editable = store.parse({"zaehlertausch": list(changes)})
    return Service(FakeVM(samples), load_settings({**FACTOR_1, **env}, editable), clock=lambda: now_dt.timestamp())


def test_overview_day_with_gap_and_glitch():
    start = ts_of(date(2026, 10, 10))
    gap = (ts_of(date(2026, 10, 12), 1), ts_of(date(2026, 10, 12), 6) + 1800)
    samples = make_samples(start, ts_of(date(2026, 10, 13), 12), gap=gap, zero_at=ts_of(date(2026, 10, 12), 9))
    svc = service_at(samples, datetime(2026, 10, 13, 11, 42, tzinfo=TZ))
    res = asyncio.run(svc.overview("day", date(2026, 10, 12)))
    assert res["label"] == "Gestern · Montag, 12. Oktober 2026"
    assert abs(res["totals"]["voll"] - 240) < 0.5 and abs(res["totals"]["ueber"] - 240) < 0.5
    assert abs(res["totals"]["bezug"] - 48) < 0.5
    hours = res["buckets"]
    assert hours[3]["estimated"] and not hours[12]["estimated"]
    assert abs(hours[3]["voll"] - 10) < 0.3  # Lücke gleichmäßig verteilt
    assert abs(res["base_load_kw"] - 2) < 0.05
    assert res["compare"]["pct"] is not None and abs(res["compare"]["pct"]) < 1


def test_overview_today_running_and_navigation():
    start = ts_of(date(2026, 10, 10))
    samples = make_samples(start, ts_of(date(2026, 10, 13), 11, ) + 42 * 60)
    svc = service_at(samples, datetime(2026, 10, 13, 11, 42, tzinfo=TZ))
    res = asyncio.run(svc.overview("day", date(2026, 10, 13)))
    assert res["running"] and res["next_date"] is None and res["prev_date"] == "2026-10-12"
    assert res["buckets"][12]["future"] and not res["buckets"][11]["future"]
    assert abs(res["totals"]["voll"] - 10 * 11.7) < 0.5
    assert "bis 11:42 Uhr" in res["compare"]["text"]
    first = asyncio.run(svc.overview("day", date(2026, 10, 10)))
    assert first["prev_date"] is None
    # Monat, in dem die Daten erst am 10. beginnen: Summe ab Datenbeginn
    month = asyncio.run(svc.overview("month", date(2026, 10, 1)))
    assert abs(month["totals"]["voll"] - 10 * (72 + 11.7)) < 1
    assert month["compare"]["pct"] is None  # Vormonat ohne Daten


def test_overview_gap_over_midnight_counts_in_both_days():
    start = ts_of(date(2026, 10, 10))
    gap = (ts_of(date(2026, 10, 12), 20), ts_of(date(2026, 10, 13), 3))
    samples = make_samples(start, ts_of(date(2026, 10, 13), 12), gap=gap)
    svc = service_at(samples, datetime(2026, 10, 13, 11, 42, tzinfo=TZ))
    day = asyncio.run(svc.overview("day", date(2026, 10, 12)))
    assert abs(day["totals"]["voll"] - 240) < 0.5
    assert day["totals"]["estimated"]


def test_first_data_is_refreshed_after_restore():
    now = datetime(2026, 10, 13, 11, 42, tzinfo=TZ).timestamp()
    clock = [now]
    vm = FakeVM(make_samples(ts_of(date(2026, 10, 10)), ts_of(date(2026, 10, 13), 11)))
    svc = Service(vm, load_settings(FACTOR_1, store.Einstellungen()), clock=lambda: clock[0])
    assert asyncio.run(svc.first_data()) == ts_of(date(2026, 10, 10))
    vm.samples = make_samples(ts_of(date(2026, 10, 1)), ts_of(date(2026, 10, 13), 11))  # Restore mit älteren Daten
    clock[0] += 11 * 60
    assert asyncio.run(svc.first_data()) == ts_of(date(2026, 10, 1))


def test_overview_reader_offline_keeps_totals():
    start = ts_of(date(2026, 10, 12))
    samples = make_samples(start, ts_of(date(2026, 10, 13), 9))  # seit 9 Uhr keine Daten mehr
    svc = service_at(samples, datetime(2026, 10, 13, 11, 42, tzinfo=TZ))
    res = asyncio.run(svc.overview("day", date(2026, 10, 13)))
    assert abs(res["totals"]["voll"] - 90) < 0.5
    assert res["buckets"][10]["nodata"]


def test_long_gap_days_are_estimated_like_in_month_view():
    # Lesekopf 7 Tage ohne Verbindung: Jeder Tag der Lücke wird geschätzt (240 kWh), wie in der Monatsansicht
    gap = (ts_of(date(2026, 10, 5)), ts_of(date(2026, 10, 12)))
    samples = make_samples(ts_of(date(2026, 10, 1)), ts_of(date(2026, 10, 20)), gap=gap)
    svc = service_at(samples, datetime(2026, 10, 20, 12, tzinfo=TZ))
    for d in (5, 8, 11):
        res = asyncio.run(svc.overview("day", date(2026, 10, d)))
        assert abs(res["totals"]["voll"] - 240) < 0.5 and abs(res["totals"]["bezug"] - 48) < 0.5
        assert all(b["estimated"] for b in res["buckets"])
    week = asyncio.run(svc.overview("week", date(2026, 10, 7)))
    assert abs(week["totals"]["voll"] - 7 * 240) < 1


def test_overview_dst_day_totals():
    start = ts_of(date(2026, 10, 23))
    samples = make_samples(start, ts_of(date(2026, 10, 27)))
    svc = service_at(samples, datetime(2026, 10, 27, 12, 0, tzinfo=TZ))
    res = asyncio.run(svc.overview("day", date(2026, 10, 25)))
    assert len(res["buckets"]) == 25
    assert abs(res["totals"]["voll"] - 250) < 0.5


def test_akku_series():
    start = ts_of(date(2026, 10, 10))
    samples = make_samples(start, ts_of(date(2026, 10, 13), 11))
    svc = service_at(samples, datetime(2026, 10, 13, 11, 0, tzinfo=TZ))
    res = asyncio.run(svc.akku())
    assert res["available"] and not res["full"]
    assert abs(sum(res["ueber"]) - 10 * (res["days"] * 24)) < 1
    assert res["defaults"] == {"price_ct": 28, "feedin_ct": 7.5, "after_eeg_ct": 4, "battery_eur_kwh": 450, "battery_fix_eur": 4000,
                               "eff_pct": 88, "ageing_pct": 2, "life_years": 15, "opex_pct": 0.5, "plants": []}


# ---------- Wandlerfaktor, Zähler- und Wandlertausch ----------

def test_factor_correction_applies_to_all_stored_data():
    # Faktor nachträglich von 1 auf 40 korrigiert: alle Mengen ×40, ohne Sprung oder verworfene Werte
    samples = make_samples(ts_of(date(2026, 10, 10)), ts_of(date(2026, 10, 13), 12), kw_einsp=2.0)  # 2 kW × 40 = 80 kW
    now = datetime(2026, 10, 13, 11, 42, tzinfo=TZ)
    res = asyncio.run(service_at(samples, now, HOFWATT_FAKTOR_Z2="40").overview("day", date(2026, 10, 12)))
    assert abs(res["totals"]["voll"] - 48 * 40) < 5
    assert abs(res["totals"]["ueber"] - 48) < 0.5  # Zähler 1 unverändert
    live = asyncio.run(service_at(samples, now, HOFWATT_FAKTOR_Z2="40").live())
    z2 = live["meters"][1]
    assert z2["faktor"] == 40 and abs(z2["einspeisung_kwh"] - z2["einspeisung_kwh_roh"] * 40) < 1e-6


def _swap_samples(swap_at, new_start=0.5):
    """Zähler 1 wird um `swap_at` getauscht: alter Zähler endet, neuer beginnt bei `new_start` (Display)."""
    start = ts_of(date(2026, 10, 10))
    s = make_samples(start, ts_of(date(2026, 10, 13), 12))
    for key in [("z1", "bezug_kwh"), ("z1", "einspeisung_kwh")]:
        rows = s[key]
        end_old = [v for t, v in rows if t < swap_at][-1]
        s[key] = [(t, v) if t < swap_at else (t, new_start + v - end_old) for t, v in rows if not swap_at <= t < swap_at + 1800]
    old = {k[1]: [v for t, v in s[k] if t < swap_at][-1] for k in [("z1", "bezug_kwh"), ("z1", "einspeisung_kwh")]}
    return s, old


def test_meter_swap_keeps_totals_continuous():
    swap_at = ts_of(date(2026, 10, 12), 10)
    samples, old = _swap_samples(swap_at)
    change = [{"zaehler": "z1", "ab": "2026-10-12 10:00", "alt": old, "neu": {"bezug_kwh": 0.5, "einspeisung_kwh": 0.5}}]
    svc = service_at(samples, datetime(2026, 10, 13, 11, 42, tzinfo=TZ), changes=change)
    day = asyncio.run(svc.overview("day", date(2026, 10, 12)))
    assert abs(day["totals"]["ueber"] - 240) < 6  # nur die halbe Stunde ohne Zähler fehlt (wird geschätzt)
    assert abs(day["totals"]["bezug"] - 48) < 2
    assert asyncio.run(svc.rejected()) == []


def test_meter_swap_without_entry_is_reported():
    swap_at = ts_of(date(2026, 10, 12), 10)
    samples, _ = _swap_samples(swap_at)
    svc = service_at(samples, datetime(2026, 10, 13, 11, 42, tzinfo=TZ))
    assert asyncio.run(svc.rejected()) == ["z1"]
    assert asyncio.run(svc.live())["rejected"] == ["z1"]


def test_transformer_change_switches_factor_from_date():
    # Wandler von Zähler 2 am 12.10. um 0 Uhr getauscht: vorher Faktor 1, jetzt Faktor 2 – gleicher Zähler zählt weiter
    swap_at = ts_of(date(2026, 10, 12))
    samples = make_samples(ts_of(date(2026, 10, 10)), ts_of(date(2026, 10, 13), 12))
    rows = samples[("z2", "einspeisung_kwh")]
    at_swap = [v for t, v in rows if t <= swap_at][-1]
    samples[("z2", "einspeisung_kwh")] = [(t, v if t <= swap_at else at_swap + (v - at_swap) / 2) for t, v in rows]
    stand = {"bezug_kwh": 10.0, "einspeisung_kwh": at_swap}
    change = [{"zaehler": "z2", "ab": "2026-10-12T00:00:00+02:00", "faktor_alt": 1, "alt": stand}]
    svc = service_at(samples, datetime(2026, 10, 13, 11, 42, tzinfo=TZ), changes=change, HOFWATT_FAKTOR_Z2="2")
    for d in (date(2026, 10, 11), date(2026, 10, 12)):  # vor und nach dem Tausch je 240 kWh
        assert abs(asyncio.run(svc.overview("day", d))["totals"]["voll"] - 240) < 0.5
    assert asyncio.run(svc.live())["meters"][1]["faktor"] == 2


@pytest.mark.parametrize("entry, loc, message", [
    ({"zaehler": "z3", "ab": "2028-05-02T10:00", "faktor_alt": 2, "alt": {"bezug_kwh": 1, "einspeisung_kwh": 1}},
     "zaehlertausch.0.zaehler", "muss z1 oder z2 sein"),
    ({"zaehler": "z1", "ab": "2028-05-02T10:00", "faktor_alt": 2}, "zaehlertausch.0.alt", "fehlt"),
    ({"zaehler": "z1", "ab": "2028-05-02T10:00", "alt": {"bezug_kwh": 1, "einspeisung_kwh": 1}}, "zaehlertausch.0",
     "Stände des neuen Zählers"),
    ({"zaehler": "z1", "ab": "kaputt", "faktor_alt": 2, "alt": {"bezug_kwh": 1, "einspeisung_kwh": 1}},
     "zaehlertausch.0.ab", "kein gültiges Datum"),
])
def test_meter_change_errors_are_readable(entry, loc, message):
    with pytest.raises(store.SettingsError) as e:
        store.parse({"zaehlertausch": [entry]})
    assert e.value.errors[0]["loc"] == loc and message in e.value.errors[0]["text"]
    assert e.value.errors[0]["feld"].startswith("Zählertausch 1")


def test_calibration_with_two_changes():
    # Faktor 50 → Wandlertausch auf 40 → Zählertausch (Faktor bleibt 40)
    change = [
        {"zaehler": "z1", "ab": "2027-01-01", "faktor_alt": 50, "alt": {"bezug_kwh": 100, "einspeisung_kwh": 200}},
        {"zaehler": "z1", "ab": "2028-01-01", "alt": {"bezug_kwh": 150, "einspeisung_kwh": 260}, "neu": {"bezug_kwh": 0, "einspeisung_kwh": 0}},
    ]
    cal = load_settings({"HOFWATT_FAKTOR_Z1": "40"}, store.parse({"zaehlertausch": change})).calibrations[("z1", "bezug_kwh")]
    t1, t2 = ts_of(date(2027, 1, 1)), ts_of(date(2028, 1, 1))
    assert cal.real(t1 - 1, 100) == 5000 == cal.real(t1, 100)  # nahtlos beim Wandlertausch
    assert cal.real(t2 - 1, 150) == 5000 + 50 * 40 == cal.real(t2, 0)  # nahtlos beim Zählertausch
    assert cal.factor_at(t1 - 1) == 50 and cal.factor_at(t2) == 40


# ---------- Einstellungen (Datei, PV-Anlagen, Seite mit PIN) ----------

PLANTS = [
    {"name": "Stall Süd", "kwp": 30, "verguetung_ct": 12.5, "inbetriebnahme": "2010-05-01"},
    {"name": "Halle", "kwp": 30, "verguetung_ct": 8.1, "inbetriebnahme": "2014-03-01", "eeg_ende": "2035-06-30"},
    {"name": "Scheune (Volleinspeisung)", "zaehler": "z2", "kwp": 40, "verguetung_ct": 6.2, "inbetriebnahme": "2022-08-01"},
]


def test_akku_defaults_with_plants_behind_meter_1():
    samples = make_samples(ts_of(date(2026, 10, 10)), ts_of(date(2026, 10, 13), 11))
    svc = service_at(samples, datetime(2026, 10, 13, 11, 0, tzinfo=TZ))
    svc.apply(load_settings(FACTOR_1, store.parse({"anlagen": PLANTS, "tarife": {"nach_eeg_ct": 3.5}})))
    d = asyncio.run(svc.akku())["defaults"]
    assert d["after_eeg_ct"] == 3.5
    # Ende = 31.12. des 20. Jahres nach der Inbetriebnahme, außer es ist eingetragen; Volleinspeisung zählt nicht
    assert d["plants"] == [{"name": "Stall Süd", "kwp": 30, "ct": 12.5, "end": "2030-12-31"},
                           {"name": "Halle", "kwp": 30, "ct": 8.1, "end": "2035-06-30"}]


def test_settings_file_roundtrip_and_broken_file(tmp_path):
    path = tmp_path / "einstellungen.json"
    env = {**FACTOR_1, "HOFWATT_EINSTELLUNGEN": str(path)}
    assert load_settings(env).editable == store.Einstellungen()  # keine Datei: Vorgaben
    e = store.parse({"anlagen": PLANTS, "akku": {"preis_eur_kwh": 500}})
    store.save(path, e)
    store.save(path, e)
    assert load_settings(env).editable == e and path.with_suffix(".bak").exists()
    path.write_text('{"akku": {"preis_eur_kwh": -1}}')
    with pytest.raises(ConfigError, match="Akku › Preis je kWh: darf nicht kleiner als 0 sein"):
        load_settings(env)


@pytest.fixture
def api(tmp_path, monkeypatch):
    monkeypatch.setenv("HOFWATT_EINSTELLUNGEN", str(tmp_path / "einstellungen.json"))
    monkeypatch.setenv("HOFWATT_EINSTELLUNGEN_PIN", "123456")
    monkeypatch.setenv("HOFWATT_FAKTOR_Z1", "1")

    async def no_wait(_):
        return None

    monkeypatch.setattr(main.asyncio, "sleep", no_wait)
    samples = make_samples(ts_of(date(2026, 10, 10)), ts_of(date(2026, 10, 13), 12))
    with TestClient(main.app) as client:
        svc = main.app.state.service
        svc.vm = FakeVM(samples)
        svc.clock = lambda: datetime(2026, 10, 13, 11, 42, tzinfo=TZ).timestamp()
        yield client, tmp_path / "einstellungen.json"


def test_settings_api_needs_pin(api):
    client, path = api
    got = client.get("/api/settings").json()
    assert got["pin_set"] and got["editable"]["tarife"]["strompreis_ct"] == 28 and got["fixed"]["faktor"]["z1"] == 1
    body = {**got["editable"], "anlagen": PLANTS}
    assert client.put("/api/settings", json=body).status_code == 403
    assert client.put("/api/settings", json=body, headers={"X-Hofwatt-Pin": "000000"}).status_code == 403
    assert client.post("/api/settings/pin", headers={"X-Hofwatt-Pin": "123456"}).status_code == 204
    assert not path.exists()
    r = client.put("/api/settings", json=body, headers={"X-Hofwatt-Pin": "123456"})
    assert r.status_code == 200 and r.json()["editable"]["anlagen"][0]["name"] == "Stall Süd"
    assert json.loads(path.read_text())["anlagen"][1]["eeg_ende"] == "2035-06-30"
    assert len(client.get("/api/akku").json()["defaults"]["plants"]) == 2  # sofort wirksam, ohne Neustart


def test_settings_api_reports_errors_in_german(api):
    client, path = api
    body = {"anlagen": [{**PLANTS[0], "kwp": "viel"}],
            "zaehlertausch": [{"zaehler": "z1", "ab": "2027-05-02T10:00", "faktor_alt": 40, "alt": {"bezug_kwh": 1, "einspeisung_kwh": 1}}]}
    r = client.put("/api/settings", json=body, headers={"X-Hofwatt-Pin": "123456"})
    assert r.status_code == 422
    assert r.json()["errors"] == [{"loc": "anlagen.0.kwp", "feld": "PV-Anlage 1 › Leistung", "text": "ist keine Zahl"}]
    body["anlagen"][0]["kwp"] = 30
    r = client.put("/api/settings", json=body, headers={"X-Hofwatt-Pin": "123456"})
    assert r.json()["errors"][0]["text"] == "liegt in der Zukunft" and not path.exists()


def test_meter_swap_entered_in_settings_applies_immediately(api):
    client, _ = api
    swap_at = ts_of(date(2026, 10, 12), 10)
    samples, old = _swap_samples(swap_at)
    main.app.state.service.vm = FakeVM(samples)
    assert client.get("/api/live").json()["rejected"] == ["z1"]
    body = {"zaehlertausch": [{"zaehler": "z1", "ab": "2026-10-12T10:00", "alt": old, "neu": {"bezug_kwh": 0.5, "einspeisung_kwh": 0.5}}]}
    assert client.put("/api/settings", json=body, headers={"X-Hofwatt-Pin": "123456"}).status_code == 200
    assert client.get("/api/live").json()["rejected"] == []
    assert abs(client.get("/api/overview?unit=day&date=2026-10-12").json()["totals"]["ueber"] - 240) < 6


def test_settings_api_locks_after_too_many_wrong_pins(api):
    client, _ = api
    for _ in range(main.PIN_MAX_FAILS):
        assert client.post("/api/settings/pin", headers={"X-Hofwatt-Pin": "1"}).status_code == 403
    assert client.post("/api/settings/pin", headers={"X-Hofwatt-Pin": "123456"}).status_code == 429


def test_settings_api_without_pin_is_read_only(api, monkeypatch):
    client, _ = api
    main.app.state.service.s = load_settings({"HOFWATT_FAKTOR_Z1": "1"}, store.Einstellungen())
    assert client.get("/api/settings").json()["pin_set"] is False
    r = client.put("/api/settings", json={}, headers={"X-Hofwatt-Pin": ""})
    assert r.status_code == 403 and "HOFWATT_EINSTELLUNGEN_PIN" in r.json()["detail"]


def test_placeholder_pin_counts_as_unset():
    assert load_settings({"HOFWATT_EINSTELLUNGEN_PIN": "bitte-aendern"}, store.Einstellungen()).pin == ""
    assert load_settings({"HOFWATT_EINSTELLUNGEN_PIN": " 482913 "}, store.Einstellungen()).pin == "482913"


# ---------- Auffälligkeiten (Wechselrichter-Ausfall, Grundlast) ----------

import math  # noqa: E402

ALERT_NOW = datetime(2026, 6, 20, 16, 30, tzinfo=TZ)


def farm_samples(days, now=ALERT_NOW, change=None, step=300):
    """Hof mit Sonne (10–15 Uhr kräftig), 60 kWp hinter Zähler 1, 40 kWp Volleinspeisung, Grundlast 1,2 kW.
    `change(dt)` → (Faktor PV Zähler 1, Faktor PV Zähler 2, zusätzlicher Verbrauch in kW)."""
    end = int(now.timestamp())
    start = end - days * 86400
    kwh = {("z1", "bezug_kwh"): 1000.0, ("z1", "einspeisung_kwh"): 5000.0, ("z2", "bezug_kwh"): 10.0, ("z2", "einspeisung_kwh"): 8000.0}
    s = {k: [] for k in kwh}
    for t in range(start, end, step):
        dt = datetime.fromtimestamp(t, TZ)
        h = dt.hour + dt.minute / 60
        sun = max(0.0, math.sin((h - 5) / 16 * math.pi)) ** 1.5 * (0.7 + 0.3 * ((dt.day * 7) % 5) / 4)  # Tage verschieden sonnig
        f1, f2, extra = change(dt) if change else (1, 1, 0)
        load = (6.0 if 6 <= h < 20 else 1.2) + extra
        net = load - 45 * sun * f1
        hours = step / 3600
        kwh[("z1", "bezug_kwh")] += max(net, 0) * hours
        kwh[("z1", "einspeisung_kwh")] += max(-net, 0) * hours
        kwh[("z2", "einspeisung_kwh")] += 30 * sun * f2 * hours
        for k, v in kwh.items():
            s[k].append((t, v))
    return s


def alert_ids(samples, now=ALERT_NOW):
    res = asyncio.run(service_at(samples, now).alerts())
    return res, [a["id"] for a in res["items"]]


def test_alerts_wait_for_four_weeks_of_data():
    res, _ = alert_ids(farm_samples(20))
    assert res == {"active": False, "days_left": 8, "items": []}


def test_alerts_quiet_on_normal_operation():
    res, ids = alert_ids(farm_samples(40))
    assert res["active"] and ids == []


def test_alert_full_feed_in_inverter_down_today():
    res, ids = alert_ids(farm_samples(40, change=lambda dt: (1, 0 if dt.date() == ALERT_NOW.date() and dt.hour >= 9 else 1, 0)))
    assert ids == ["z2_aus"] and "Heute von 9 bis 16 Uhr" in res["items"][0]["text"]


def test_alert_full_feed_in_delivers_less():
    since = date(2026, 6, 16)
    res, ids = alert_ids(farm_samples(40, change=lambda dt: (1, 0.5 if dt.date() >= since else 1, 0)))
    assert ids == ["z2_weniger"] and re.match(r"Seit 16\.06\. liefert die Volleinspeisung mittags rund (49|50|51) % weniger", res["items"][0]["text"])


def test_alert_less_surplus_at_meter_1():
    since = date(2026, 6, 15)
    _, ids = alert_ids(farm_samples(40, change=lambda dt: (0.5 if dt.date() >= since else 1, 1, 0)))
    assert ids == ["z1_weniger"]


def test_alert_base_load_rises():
    since = date(2026, 6, 14)
    res, ids = alert_ids(farm_samples(40, change=lambda dt: (1, 1, 1.0 if dt.date() >= since else 0)))
    assert ids == ["grundlast"]
    assert "2,2 kW" in res["items"][0]["text"] and "1,2 kW" in res["items"][0]["text"] and "8.760 kWh" in res["items"][0]["text"]
    assert "2.453 €" in res["items"][0]["text"]  # 8.760 kWh × 28 ct


def test_alert_single_night_spike():
    res, ids = alert_ids(farm_samples(40, change=lambda dt: (1, 1, 4.0 if dt.date() == ALERT_NOW.date() and dt.hour < 4 else 0)))
    assert ids == ["grundlast_nacht"] and "Letzte Nacht" in res["items"][0]["text"]


def test_alert_winter_day_without_full_feed_in():
    winter = datetime(2026, 1, 20, 16, 30, tzinfo=TZ)
    yesterday = date(2026, 1, 19)
    # Winter: Zähler 1 hat kaum Überschuss (hoher Verbrauch), Zähler 2 gestern ganz ohne Ertrag (Schnee oder Ausfall)
    res, ids = alert_ids(farm_samples(40, now=winter, change=lambda dt: (0.1, 0 if dt.date() == yesterday else 0.3, 0)), now=winter)
    assert ids == ["z2_aus"] and "Schnee" in res["items"][0]["text"]


def test_many_ranges_do_not_block_the_app(api):
    """CVE-2025-62727: Tausende Teilbereiche in einem Range-Header kosteten Sekunden Rechenzeit je Anfrage."""
    client, _ = api
    header = "bytes=" + ",".join(f"{2 * i}-{2 * i}" for i in range(2000))
    assert client.get("/app.js", headers={"Range": header}).status_code != 206  # nicht einzeln beantwortet
    assert client.get("/app.js", headers={"Range": "bytes=0-9"}).status_code == 206


def test_public_delete_key_is_detected():
    """Der Platzhalter steht im öffentlichen Repo: Nimmt die Datenbank ihn an, soll die App warnen."""
    import httpx

    from hofwatt.vm import VM

    def check(accepts):
        calls = []

        def handler(request):
            calls.append(request)
            return httpx.Response(204 if accepts(request.url.params["authKey"]) else 401)

        async def go():
            async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
                return await VM("http://vm", client).delete_unprotected()

        result = asyncio.run(go())
        assert "strom" not in calls[0].url.params["match[]"]  # die Probe trifft nie echte Messwerte
        return result

    assert check(lambda key: key == "bitte-aendern-lange-zeichenfolge")  # Vorlage unverändert
    assert check(lambda key: True)  # gar kein Schlüssel gesetzt
    assert not check(lambda key: key == "eigener")


def test_settings_page_shows_whether_deleting_is_protected(api):
    client, _ = api
    assert client.get("/api/settings").json()["fixed"]["loeschen_offen"] is False
    main.app.state.service.vm.open = True
    assert client.get("/api/settings").json()["fixed"]["loeschen_offen"] is True


PIN = {"X-Hofwatt-Pin": "123456"}


def test_absurd_settings_are_rejected_when_saving(api):
    client, path = api
    stand = {"bezug_kwh": 1, "einspeisung_kwh": 1}
    swap = {"zaehler": "z1", "ab": "2026-10-12T10:00", "alt": stand, "neu": stand}
    for body, loc in [
        ({"anlagen": [{**PLANTS[0], "inbetriebnahme": "9990-01-01", "eeg_ende": None}]}, "anlagen.0.inbetriebnahme"),
        ({"anlagen": [{**PLANTS[0], "inbetriebnahme": "0203-01-01", "eeg_ende": None}]}, "anlagen.0.inbetriebnahme"),
        ({"zaehlertausch": [{**swap, "ab": "0026-10-12T10:00"}]}, "zaehlertausch.0.ab"),
        ({"zaehlertausch": [{**swap, "alt": {**stand, "bezug_kwh": "inf"}}]}, "zaehlertausch.0.alt.bezug_kwh"),
        ({"zaehlertausch": [{**swap, "neu": {**stand, "einspeisung_kwh": "1e999"}}]}, "zaehlertausch.0.neu.einspeisung_kwh"),
    ]:
        r = client.put("/api/settings", json=body, headers=PIN)
        assert r.status_code == 422 and [e["loc"] for e in r.json()["errors"]] == [loc] and not path.exists(), body
    ok = {"anlagen": [{**PLANTS[0], "inbetriebnahme": "2004-06-30", "eeg_ende": None}], "zaehlertausch": [swap]}
    assert client.put("/api/settings", json=ok, headers=PIN).status_code == 200


def test_absurd_settings_already_saved_do_not_break_the_app(api):
    """Früher ließ sich ein Tippfehler wie „9990“ speichern – die Datei muss weiter lesbar sein."""
    client, path = api
    path.write_text(json.dumps({"anlagen": [{**PLANTS[0], "inbetriebnahme": "9990-01-01", "eeg_ende": None}]}))
    svc = main.app.state.service
    svc.apply(load_settings({"HOFWATT_EINSTELLUNGEN": str(path), "HOFWATT_EINSTELLUNGEN_PIN": "123456"}))
    assert client.get("/api/akku").status_code == 200
    assert client.get("/api/settings").status_code == 200


def test_extreme_dates_are_answered_not_crashed(api):
    client, _ = api
    for unit in ("day", "week", "month", "year"):
        for day in ("0001-01-01", "0001-01-05", "1969-12-31"):
            assert client.get(f"/api/overview?unit={unit}&date={day}").status_code == 400, (unit, day)
        for day in ("1971-01-01", "9999-12-31"):
            assert client.get(f"/api/overview?unit={unit}&date={day}").status_code == 200, (unit, day)


def test_old_gap_is_estimated_after_a_later_meter_swap():
    """Lücke 5.–12.10., Zählertausch am 16.10.: Danach zählt der neue Zähler wieder von vorn, der erste Wert nach der
    Lücke ist also nicht mehr der kleinste."""
    gap = (ts_of(date(2026, 10, 5)), ts_of(date(2026, 10, 12)))
    swap = ts_of(date(2026, 10, 16), 10)
    samples = make_samples(ts_of(date(2026, 10, 1)), ts_of(date(2026, 10, 20)), gap=gap)
    old = {}
    for name in ("bezug_kwh", "einspeisung_kwh"):
        rows = samples[("z1", name)]
        old[name] = [v for t, v in rows if t < swap][-1]
        samples[("z1", name)] = [(t, v if t < swap else 0.5 + v - old[name]) for t, v in rows]
    change = [{"zaehler": "z1", "ab": "2026-10-16 10:00", "alt": old, "neu": {"bezug_kwh": 0.5, "einspeisung_kwh": 0.5}}]
    svc = service_at(samples, datetime(2026, 10, 20, 12, tzinfo=TZ), changes=change)
    day = asyncio.run(svc.overview("day", date(2026, 10, 8)))["totals"]
    assert day["ueber"] is not None and abs(day["ueber"] - 240) < 5 and day["estimated"]


@pytest.mark.parametrize("query", ["akku", "rejected", "alerts"])
def test_saving_during_a_calculation_does_not_leave_old_results(query):
    swap_at = ts_of(date(2026, 10, 12), 10)
    samples, old = _swap_samples(swap_at)
    new = {"tarife": {"strompreis_ct": 99},
           "zaehlertausch": [{"zaehler": "z1", "ab": "2026-10-12T10:00", "alt": old, "neu": {"bezug_kwh": 0.5, "einspeisung_kwh": 0.5}}]}
    svc = service_at(samples, datetime(2026, 10, 13, 11, 42, tzinfo=TZ))
    svc.vm.instant, svc.vm.range = (_slow(f) for f in (svc.vm.instant, svc.vm.range))

    async def run():
        running = asyncio.create_task(getattr(svc, query)())
        await asyncio.sleep(0.005)  # mitten in der Berechnung speichert jemand
        svc.apply(with_editable(svc.s, store.parse(new)))
        await running
        return getattr(svc, f"_{query}"), await getattr(svc, query)()

    cached, after = asyncio.run(run())
    assert cached is None
    if query == "akku":
        assert after["defaults"]["price_ct"] == 99
    if query == "rejected":
        assert after == []


def _slow(f):
    async def call(*args):
        await asyncio.sleep(0.02)
        return await f(*args)
    return call


# ---------- Ein Zähler abgeschaltet ----------

def test_disabled_meter_is_left_out_everywhere(api):
    client, _ = api
    svc = main.app.state.service
    svc.vm = FakeVM({k: v for k, v in svc.vm.samples.items() if k[0] == "z1"})  # Zähler 2 hat noch nie gesendet
    before = client.get("/api/overview").json()
    assert client.get("/api/live").json()["stale"] == ["z2"]

    r = client.put("/api/settings", json={"aktive_zaehler": "z1"}, headers={"X-Hofwatt-Pin": "123456"})
    assert r.status_code == 200
    live = client.get("/api/live").json()
    assert live["stale"] == [] and [m["zaehler"] for m in live["meters"]] == ["z1"]
    assert live["meters"][0]["kw"] == -0.1
    after = client.get("/api/overview").json()
    assert after["zaehler"] == ["z1"] and after["totals"] == before["totals"]


def test_disabled_meter_with_old_values_does_not_count():
    svc = service_at(make_samples(ts_of(date(2026, 10, 10)), ts_of(date(2026, 10, 13), 12)), datetime(2026, 10, 13, 11, 42, tzinfo=TZ))

    def totals(active):
        svc.apply(with_editable(svc.s, store.parse({"aktive_zaehler": active})))
        return asyncio.run(svc.overview("day", date(2026, 10, 12)))["totals"]

    both, z1, z2 = totals("beide"), totals("z1"), totals("z2")
    assert both["voll"] and both["ueber"]
    assert z1["voll"] is None and z1["einspeisung"] == both["ueber"] and z1["bezug"] == both["bezug_z1"]
    assert z2["ueber"] is None and z2["einspeisung"] == both["voll"] and z2["bezug"] == both["bezug_z2"]
    assert asyncio.run(svc.akku())["available"] is False  # Zähler 1 ist aus, der Akku-Rechner braucht ihn


def test_unknown_meter_choice_is_explained():
    with pytest.raises(store.SettingsError, match="Zähler in Betrieb: muss beide, z1 oder z2 sein"):
        store.parse({"aktive_zaehler": "keiner"})


def test_base_load_is_watched_with_one_meter():
    samples = {k: v for k, v in farm_samples(40, change=lambda dt: (1, 1, 1.0 if dt.date() >= date(2026, 6, 14) else 0)).items() if k[0] == "z1"}
    svc = service_at(samples, ALERT_NOW)
    svc.apply(with_editable(svc.s, store.parse({"aktive_zaehler": "z1"})))
    assert [a["id"] for a in asyncio.run(svc.alerts())["items"]] == ["grundlast"]
