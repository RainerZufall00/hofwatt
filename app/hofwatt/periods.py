"""Zeiträume Tag/Woche/Monat/Jahr in Europe/Berlin – Grenzen immer Mitternacht Ortszeit."""

import calendar
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

TZ = ZoneInfo("Europe/Berlin")
UNITS = ("day", "week", "month", "year")
WEEKDAYS = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"]
WEEKDAYS_SHORT = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"]
MONTHS = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"]
MONTHS_SHORT = ["Jan", "Feb", "Mär", "Apr", "Mai", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dez"]


@dataclass
class Bucket:
    start: int
    end: int
    label: str
    tick: str
    tick_show: bool


@dataclass
class Period:
    unit: str
    anchor: date
    start: int
    end: int
    label: str
    buckets: list[Bucket] = field(default_factory=list)
    label_short: str = ""  # fürs Handy


def ts_of(d: date, hour: int = 0) -> int:
    return int(datetime(d.year, d.month, d.day, hour, tzinfo=TZ).timestamp())


def local(ts: int) -> datetime:
    return datetime.fromtimestamp(ts, TZ)


def _add_months(d: date, n: int) -> date:
    m = d.month - 1 + n
    y, m = d.year + m // 12, m % 12 + 1
    return date(y, m, min(d.day, calendar.monthrange(y, m)[1]))


def shift(unit: str, anchor: date, n: int) -> date:
    if unit == "day":
        return anchor + timedelta(days=n)
    if unit == "week":
        return anchor + timedelta(days=7 * n)
    if unit == "month":
        return _add_months(anchor, n)
    return _add_months(anchor, 12 * n)


def period(unit: str, anchor: date, today: date | None = None) -> Period:
    if unit == "day":
        start, end = ts_of(anchor), ts_of(anchor + timedelta(days=1))
        buckets = []
        for t in range(start, end, 3600):
            a = local(t)
            buckets.append(Bucket(t, t + 3600, f"{a.hour:02d}:00 – {(a.hour + 1) % 24:02d}:00 Uhr", str(a.hour), a.hour % 3 == 0))
        hours = [local(b.start).hour for b in buckets]
        for b in buckets:  # Zeitumstellung im Herbst: Stunde 2–3 gibt es zweimal
            if hours.count(local(b.start).hour) > 1:
                b.label += " (Sommerzeit)" if local(b.start).dst() else " (Winterzeit)"
        prefix = ""
        if today is not None:
            prefix = "Heute · " if anchor == today else "Gestern · " if anchor == today - timedelta(days=1) else ""
        label = f"{prefix}{WEEKDAYS[anchor.weekday()]}, {anchor.day}. {MONTHS[anchor.month - 1]} {anchor.year}"
        short = f"{prefix}{WEEKDAYS_SHORT[anchor.weekday()]}, {anchor:%d.%m.}" + ("" if today and anchor.year == today.year else f"{anchor:%Y}")
    elif unit == "week":
        monday = anchor - timedelta(days=anchor.weekday())
        start, end = ts_of(monday), ts_of(monday + timedelta(days=7))
        buckets = []
        for i in range(7):
            d = monday + timedelta(days=i)
            buckets.append(Bucket(ts_of(d), ts_of(d + timedelta(days=1)), f"{WEEKDAYS[i]}, {d.day}. {MONTHS[d.month - 1]}", WEEKDAYS_SHORT[i], True))
        sunday = monday + timedelta(days=6)
        label = f"KW {monday.isocalendar().week} · {monday:%d.%m.} – {sunday:%d.%m.%Y}"
        short = f"KW {monday.isocalendar().week} · {monday:%d.%m.}–{sunday:%d.%m.%y}"
    elif unit == "month":
        first = anchor.replace(day=1)
        days = calendar.monthrange(first.year, first.month)[1]
        start, end = ts_of(first), ts_of(_add_months(first, 1))
        buckets = []
        for day in range(1, days + 1):
            d = first.replace(day=day)
            buckets.append(Bucket(ts_of(d), ts_of(d + timedelta(days=1)), f"{WEEKDAYS[d.weekday()]}, {day}. {MONTHS[d.month - 1]}", str(day), day == 1 or day % 5 == 0))
        label = short = f"{MONTHS[first.month - 1]} {first.year}"
    elif unit == "year":
        first = date(anchor.year, 1, 1)
        start, end = ts_of(first), ts_of(date(anchor.year + 1, 1, 1))
        buckets = [
            Bucket(ts_of(date(anchor.year, m, 1)), ts_of(_add_months(date(anchor.year, m, 1), 1)), f"{MONTHS[m - 1]} {anchor.year}", MONTHS_SHORT[m - 1], True)
            for m in range(1, 13)
        ]
        label = short = f"Jahr {anchor.year}"
    else:
        raise ValueError(f"unbekannter Zeitraum: {unit}")
    return Period(unit, anchor, start, end, label, buckets, short)


def same_span_end(unit: str, prev: Period, now: int) -> int:
    """Vergleichszeitpunkt im Vorzeitraum: gleiche Uhrzeit bzw. gleicher Tag, eine Einheit früher."""
    n = local(now)
    d = shift(unit, n.date(), -1)
    t = int(datetime(d.year, d.month, d.day, n.hour, n.minute, n.second, tzinfo=TZ).timestamp())
    return max(prev.start, min(prev.end, t))
