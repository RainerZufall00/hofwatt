"""Auswertungen für die Oberfläche – Mengen immer als Differenz bereinigter Zählerstände.

Gelesen werden die Rohwerte (Display) der Zähler; Wandlerfaktor und Zähler-/Wandlertausch rechnet die App selbst ein
(config.Calibration). So wirkt eine Korrektur des Faktors in der Docker-Konfiguration – oder ein nachträglich eingetragener Tausch –
auch rückwirkend auf alle gespeicherten Daten.
"""

import asyncio
import bisect
import time
from datetime import date, timedelta

from . import alerts
from .config import Settings
from .periods import Period, local, period, same_span_end, shift, ts_of
from .series import Counter, clean
from .vm import VM

SERIES = (("z1", "bezug_kwh"), ("z1", "einspeisung_kwh"), ("z2", "bezug_kwh"), ("z2", "einspeisung_kwh"))
COUNTERS = '{__name__=~"strom_(bezug|einspeisung)_kwh_roh"}'
MARGIN = 48 * 3600  # so weit vor und nach dem Zeitraum wird gelesen, damit Lücken an den Grenzen interpoliert werden können
ANCHOR_LOOKBACK = 400 * 86400  # längere Lücke: so weit wird nach dem letzten Wert davor gesucht
STALE_AFTER = 300
PREV_WORD = {"day": "gestern", "week": "Vorwoche", "month": "Vormonat", "year": "Vorjahr"}
PREV_NOUN = {"day": "Vortag", "week": "Vorwoche", "month": "Vormonat", "year": "Vorjahr"}
PREV_IN = {"day": "am Vortag", "week": "in der Vorwoche", "month": "im Vormonat", "year": "im Vorjahr"}
AKKU_STEP = 300
AKKU_CACHE_SECONDS = 600
FIRST_DATA_CACHE_SECONDS = 600  # nach einem Restore mit älteren Daten erscheinen diese spätestens dann
CHECK_DAYS = 400  # so weit zurück wird geprüft, ob neue Messwerte zum bisherigen Zählerstand passen
CHECK_CACHE_SECONDS = 600
REJECTED_AFTER = 2 * 3600  # so lange dürfen gemessene Werte verworfen werden, bevor die App warnt


def _add(*xs):
    xs = [x for x in xs if x is not None]
    return sum(xs) if xs else None


def _key(metric: dict):
    return metric.get("zaehler"), metric.get("__name__", "").removeprefix("strom_").removesuffix("_roh")


class Service:
    def __init__(self, vm: VM, settings: Settings, clock=time.time):
        self.vm = vm
        self.s = settings
        self.clock = clock
        self._first_data: tuple[float, int] | None = None
        self._akku: tuple[float, dict] | None = None
        self._rejected: tuple[float, list[str]] | None = None
        self._alerts: tuple[float, dict] | None = None

    def apply(self, settings: Settings) -> None:
        """Neue Einstellungen übernehmen (nach dem Speichern auf der Einstellungsseite)."""
        self.s = settings
        self._akku = None
        self._rejected = None
        self._alerts = None

    def now(self) -> int:
        return int(self.clock())

    async def first_data(self) -> int | None:
        now = self.now()
        if self._first_data is None or now - self._first_data[0] >= FIRST_DATA_CACHE_SECONDS:
            res = await self.vm.instant(f"min(tfirst_over_time({COUNTERS}[36500d]))", now)
            if not res:
                return None
            self._first_data = (now, int(res[0][1]))
        return self._first_data[1]

    async def counters(self, start: int, end: int, step: int = 3600) -> dict[tuple, Counter]:
        """Bereinigte echte Zählerstände auf dem Raster von (start − MARGIN) bis (end + MARGIN, höchstens jetzt), plus `end` selbst.
        Abgeschaltete Zähler sind leer, als gäbe es keine Messwerte."""
        grid_start = (start - MARGIN) // step * step
        grid_end = min(end + MARGIN, self.now()) // step * step
        times = list(range(grid_start, grid_end + 1, step))
        raw: dict[tuple, dict[int, float]] = {k: {} for k in SERIES if k[0] in self.s.active}
        for metric, values in await self.vm.range(f"last_over_time({COUNTERS}[{step}s]) keep_metric_names", grid_start, grid_end, step):
            if _key(metric) in raw:
                raw[_key(metric)].update(values)
        if end % step:
            bisect.insort(times, end)
            for metric, v in await self.vm.instant(f"last_over_time({COUNTERS}[15m]) keep_metric_names", end):
                if _key(metric) in raw:
                    raw[_key(metric)][end] = v
        await self._anchors(raw, times, start, end, grid_start, grid_end)
        out = {}
        for k in SERIES:
            cal = self.s.calibrations[k]
            out[k] = clean(times, {t: cal.real(t, v) for t, v in raw.get(k, {}).items() if v > 0}, self.s.max_kw)
        return out

    async def _anchors(self, raw: dict, times: list[int], start: int, end: int, grid_start: int, grid_end: int) -> None:
        """Reicht eine Lücke über den Leserand hinaus (Lesekopf länger als MARGIN ohne Verbindung), den letzten Wert davor
        bzw. den ersten danach dazuholen. So wird auch ein Tag mitten in einer langen Lücke geschätzt – mit derselben
        Summe wie in Woche, Monat und Jahr."""

        async def add(queries: tuple[str, str], ts: int) -> None:
            stamps, values = [{_key(m): v for m, v in await self.vm.instant(q, ts) if _key(m) in raw} for q in queries]
            for k, t in stamps.items():
                if k in values and values[k] > 0:
                    raw[k][int(t)] = values[k]
                    if int(t) not in times:
                        bisect.insort(times, int(t))

        if any(not any(t <= start and v > 0 for t, v in values.items()) for values in raw.values()):
            w = f"[{ANCHOR_LOOKBACK}s]"
            await add((f"tlast_over_time({COUNTERS}{w}) keep_metric_names", f"last_over_time({COUNTERS}{w}) keep_metric_names"), grid_start - 1)
        now = self.now()
        if grid_end < now - 60 and any(not any(t >= end and v > 0 for t, v in values.items()) for values in raw.values()):
            w = f"[{now - grid_end}s]"
            await add((f"tfirst_over_time({COUNTERS}{w}) keep_metric_names", f"first_over_time({COUNTERS}{w}) keep_metric_names"), now)

    @staticmethod
    def totals(c: dict[tuple, Counter], t0: int, t1: int) -> dict:
        d = {k: c[k].delta(t0, t1) for k in SERIES}
        voll, ueber = d[("z2", "einspeisung_kwh")][0], d[("z1", "einspeisung_kwh")][0]
        b1, b2 = d[("z1", "bezug_kwh")][0], d[("z2", "bezug_kwh")][0]
        return {
            "voll": voll,
            "ueber": ueber,
            "einspeisung": _add(voll, ueber),
            "bezug_z1": b1,
            "bezug_z2": b2,
            "bezug": _add(b1, b2),
            "estimated": any(e for _, e in d.values()),
        }

    def _base_load(self, c: dict[tuple, Counter], p: Period, end: int) -> float | None:
        """Ø Bezugsleistung 0–4 Uhr: nachts ist Verbrauch = Bezug."""
        energy = hours = 0.0
        d = local(p.start).date()
        while ts_of(d) < end:
            t0, t4 = ts_of(d), ts_of(d, 4)
            if t4 <= end:
                e = _add(c[("z1", "bezug_kwh")].delta(t0, t4)[0], c[("z2", "bezug_kwh")].delta(t0, t4)[0])
                if e is not None:
                    energy += e
                    hours += (t4 - t0) / 3600
            d += timedelta(days=1)
        return energy / hours if hours else None

    async def overview(self, unit: str, anchor: date) -> dict:
        now = self.now()
        today = local(now).date()
        anchor = min(anchor, today)
        p = period(unit, anchor, today)
        prev = period(unit, shift(unit, anchor, -1))
        running = p.start <= now < p.end
        end = min(p.end, now)
        cmp_end = same_span_end(unit, prev, now) if running else prev.end

        first, c, pc = await asyncio.gather(self.first_data(), self.counters(p.start, end), self.counters(prev.start, cmp_end))

        buckets = []
        for b in p.buckets:
            future = b.start >= now
            t = None if future else self.totals(c, b.start, min(b.end, now))
            buckets.append({
                "label": b.label,
                "tick": b.tick,
                "tick_show": b.tick_show,
                "future": future,
                "nodata": t is None or (t["einspeisung"] is None and t["bezug"] is None),
                "voll": t and t["voll"],
                "ueber": t and t["ueber"],
                "bezug": t and t["bezug"],
                "bezug_z2": t and t["bezug_z2"],
                "estimated": bool(t and t["estimated"]),
            })

        cur, before = self.totals(c, p.start, end), self.totals(pc, prev.start, cmp_end)
        pct = None
        prev_complete = first is not None and first <= prev.start  # nur mit vollständig gemessenem Vorzeitraum vergleichen
        if prev_complete and cur["einspeisung"] is not None and before["einspeisung"] and before["einspeisung"] > 0.5:
            pct = (cur["einspeisung"] / before["einspeisung"] - 1) * 100
        if pct is not None:
            n = local(now)
            when = (f" bis {n:%H:%M} Uhr" if unit == "day" else " zum gleichen Zeitpunkt") if running else ""
            text = f"{'+' if pct >= 0 else '−'}{abs(pct):.0f} % ggü. {PREV_WORD[unit]}{when}"
        elif not prev_complete:
            text = f"kein Vergleich möglich ({PREV_NOUN[unit]} nicht vollständig gemessen)"
        elif cur["einspeisung"] is None:
            text = "kein Vergleich möglich (keine Daten in diesem Zeitraum)"
        elif before["einspeisung"] is None:
            text = f"kein Vergleich möglich (keine Daten {PREV_IN[unit]})"
        else:
            text = f"kein Vergleich möglich ({PREV_NOUN[unit]} ohne Einspeisung)"

        nxt = shift(unit, anchor, 1)
        return {
            "unit": unit,
            "zaehler": list(self.s.active),
            "date": anchor.isoformat(),
            "label": p.label,
            "label_short": p.label_short,
            "running": running,
            "prev_date": prev.anchor.isoformat() if first is not None and prev.end > first else None,
            "next_date": nxt.isoformat() if period(unit, nxt).start <= now else None,
            "first_data": first,
            "totals": cur,
            "compare": {"pct": pct, "text": text},
            "base_load_kw": self._base_load(c, p, end),
            "buckets": buckets,
        }

    async def live(self) -> dict:
        now = self.now()
        values, seen, power, rejected, found = await asyncio.gather(
            self.vm.instant(f"last_over_time({COUNTERS}[1d]) keep_metric_names", now),
            self.vm.instant(f"tlast_over_time({COUNTERS}[1d]) keep_metric_names", now),
            self.vm.instant("last_over_time(strom_leistung_w_roh[1m])", now),
            self.rejected(),
            self.alerts(),
        )
        meters = {z: {"zaehler": z, "faktor": self.s.factor_at(z, now), "last_seen": None, "kw": None} for z in self.s.active}
        for metric, v in values:
            z, name = _key(metric)
            if z in meters:
                meters[z][name + "_roh"] = v
                meters[z][name] = v * meters[z]["faktor"]  # Stand dieses Zählers (Display × Faktor), wie er am Gerät abzulesen ist
        for metric, t in seen:
            z = metric.get("zaehler")
            if z in meters:
                meters[z]["last_seen"] = max(int(t), meters[z]["last_seen"] or 0)
        for metric, w in power:  # fehlt, wenn der Zähler ohne PIN keine Leistung ausgibt
            z = metric.get("zaehler")
            if z in meters:
                kw = w * meters[z]["faktor"] / 1000
                meters[z]["kw"] = -kw if z in self.s.inverted_power else kw  # + Bezug, − Einspeisung
        last = [m["last_seen"] for m in meters.values() if m["last_seen"]]
        return {
            "now": now,
            "updated_at": max(last) if last else None,
            "meters": list(meters.values()),
            "stale": [z for z, m in meters.items() if not m["last_seen"] or now - m["last_seen"] > STALE_AFTER],
            "rejected": rejected,
            "alerts": found,
        }

    async def rejected(self) -> list[str]:
        """Zähler, deren aktuelle Messwerte nicht zum bisherigen Zählerstand passen und deshalb verworfen werden –
        meist ein Zählertausch, der noch nicht in den Einstellungen eingetragen ist."""
        now = self.now()
        if self._rejected and now - self._rejected[0] < CHECK_CACHE_SECONDS:
            return self._rejected[1]
        settings = self.s
        c = await self.counters(now - CHECK_DAYS * 86400, now)
        bad = sorted({
            z for (z, _), counter in c.items()
            if counter.last_raw is not None and (counter.last_known is None or counter.last_raw - counter.last_known > REJECTED_AFTER)
        })
        if self.s is settings:  # wurde währenddessen gespeichert, ist das Ergebnis schon veraltet
            self._rejected = (now, bad)
        return bad

    async def alerts(self) -> dict:
        """Auffälligkeiten (alerts.py), erst ab MIN_DAYS Tagen Messdaten."""
        now = self.now()
        if self._alerts and now - self._alerts[0] < CHECK_CACHE_SECONDS:
            return self._alerts[1]
        settings = self.s
        first = await self.first_data()
        days = (now - first) / 86400 if first is not None else 0
        if days < alerts.MIN_DAYS:
            result = {"active": False, "days_left": max(1, round(alerts.MIN_DAYS - days + 0.49)), "items": []}
        else:
            today = local(now).date()
            start = ts_of(today - timedelta(days=alerts.WINDOW_DAYS))
            c = await self.counters(start, now)
            hours = []
            for t in range(start, now // 3600 * 3600, 3600):
                vals = {}
                for k in SERIES:
                    v, est = c[k].delta(t, t + 3600)
                    # abgeschalteter Zähler: 0 statt „nicht gemessen“, sonst gäbe es keine Prüfung der Grundlast
                    vals[k] = 0.0 if k[0] not in settings.active else None if est else v
                lt = local(t)
                hours.append(alerts.Hour(t, lt.date(), lt.hour, vals[("z1", "bezug_kwh")], vals[("z1", "einspeisung_kwh")],
                                         vals[("z2", "bezug_kwh")], vals[("z2", "einspeisung_kwh")]))
            last_night = today if local(now).hour >= 4 else today - timedelta(days=1)
            result = {"active": True, "items": alerts.find(hours, today, last_night, settings.editable.tarife.strompreis_ct)}
        if self.s is settings:
            self._alerts = (now, result)
        return result

    async def akku(self) -> dict:
        now = self.now()
        if self._akku and now - self._akku[0] < AKKU_CACHE_SECONDS:
            return self._akku[1]
        settings = self.s
        e = settings.editable
        defaults = {
            "price_ct": e.tarife.strompreis_ct,
            "feedin_ct": e.tarife.einspeiseverguetung_ct,
            "after_eeg_ct": e.tarife.nach_eeg_ct,
            "battery_eur_kwh": e.akku.preis_eur_kwh,
            "battery_fix_eur": e.akku.fixkosten_eur,
            "eff_pct": e.akku.wirkungsgrad_prozent,
            "ageing_pct": e.akku.alterung_prozent,
            "life_years": e.akku.lebensdauer_jahre,
            "opex_pct": e.akku.laufende_kosten_prozent,
            # nur die Anlagen hinter Zähler 1 – deren Überschuss würde der Akku speichern
            "plants": [
                {"name": a.name, "kwp": a.kwp, "ct": a.verguetung_ct, "end": a.ende.isoformat()}
                for a in e.anlagen if a.zaehler == "z1"
            ],
        }
        first = await self.first_data()
        if first is None or "z1" not in settings.active:  # gerechnet wird mit Zähler 1
            return {"available": False, "defaults": defaults}
        start = -(-max(first, now - 365 * 86400) // AKKU_STEP) * AKKU_STEP
        end = now // AKKU_STEP * AKKU_STEP
        c = await self.counters(start, end, AKKU_STEP)
        times = range(start, end + 1, AKKU_STEP)

        def deltas(key):
            out = []
            for t0, t1 in zip(times, times[1:]):
                d = c[key].delta(t0, t1)[0]
                out.append(round(d, 4) if d else 0)
            return out

        result = {
            "available": True,
            "start": start,
            "step": AKKU_STEP,
            "days": (end - start) / 86400,
            "full": end - start >= 364 * 86400,
            "bezug": deltas(("z1", "bezug_kwh")),
            "ueber": deltas(("z1", "einspeisung_kwh")),
            "defaults": defaults,
        }
        if self.s is settings:
            self._akku = (now, result)
        return result
