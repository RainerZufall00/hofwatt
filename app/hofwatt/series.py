"""Zählerstände bereinigen: Lesefehler verwerfen, Lücken interpolieren.

Regeln (siehe KONZEPT.md):
- Werte ≤ 0 sind Lesefehler.
- Ein Zählerstand fällt nie. Rückgänge werden ignoriert (Zählertausch wird vorher per Offset ausgeglichen).
- Ein Sprung nach oben, der schneller wäre als `max_kw`, ist ein Lesefehler.
- Ein Wert, unter dem die Mehrheit der nächsten Werte liegt, ist ein Lesefehler (Ausreißer nach oben).
- Fehlende Werte zwischen zwei gültigen werden linear interpoliert und als geschätzt markiert.
- Vor dem ersten und nach dem letzten gültigen Wert gibt es keinen Wert (None).
"""

from bisect import bisect_left, bisect_right
from dataclasses import dataclass

TOLERANCE_KWH = 0.5
LOOK_AHEAD = 3  # so viele folgende Werte werden zur Prüfung eines Werts herangezogen


@dataclass
class Counter:
    """Bereinigte Zählerstände an festen Zeitpunkten."""

    values: dict[int, float | None]
    estimated: dict[int, bool]

    def at(self, ts: int) -> tuple[float | None, bool]:
        return self.values.get(ts), self.estimated.get(ts, False)

    def delta(self, t0: int, t1: int) -> tuple[float | None, bool]:
        """Menge zwischen t0 und t1. Fehlt ein Rand (Datenbeginn im Zeitraum, Lesekopf gerade offline),
        zählt der erste bzw. letzte vorhandene Stand innerhalb des Zeitraums."""
        v0, e0 = self.at(t0)
        v1, e1 = self.at(t1)
        if v0 is None or v1 is None:
            known = self._known()
            lo, hi = bisect_left(known, t0), bisect_right(known, t1)
            if lo == hi:
                return None, False
            if v0 is None:
                v0, e0 = self.at(known[lo])
            if v1 is None:
                v1, e1 = self.at(known[hi - 1])
        return max(0.0, v1 - v0), e0 or e1

    def _known(self) -> list[int]:
        if not hasattr(self, "_sorted"):
            self._sorted = sorted(t for t, v in self.values.items() if v is not None)
        return self._sorted


def _plausible(v0: float, t0: int, v1: float, t1: int, max_kw: float) -> bool:
    return 0 <= v1 - v0 <= max_kw * (t1 - t0) / 3600 + TOLERANCE_KWH


def clean(times: list[int], raw: dict[int, float], max_kw: float, offsets: list[tuple[int, float]] = ()) -> Counter:
    """`times` aufsteigend; `raw` enthält die gemessenen Werte (fehlende Zeitpunkte fehlen im Dict)."""
    vals: list[float | None] = []
    for t in times:
        v = raw.get(t)
        if v is not None and v > 0:
            v += sum(off for since, off in offsets if t >= since)
            vals.append(v)
        else:
            vals.append(None)

    accepted: list[float | None] = [None] * len(times)
    present = [i for i, v in enumerate(vals) if v is not None]
    last_i = None
    for k, i in enumerate(present):
        v = vals[i]
        following = present[k + 1:k + 1 + LOOK_AHEAD]
        if last_i is None:
            # erster Wert: nur übernehmen, wenn einer der nächsten Werte dazu passt (sonst ist er selbst ein Ausreißer)
            if following and not any(_plausible(v, times[i], vals[j], times[j], max_kw) for j in following):
                continue
        elif not _plausible(accepted[last_i], times[last_i], v, times[i], max_kw):
            continue
        # Ein Ausreißer nach oben würde sonst alle echten Werte verdrängen, bis der Zähler ihn eingeholt hat
        if 2 * sum(vals[j] < v for j in following) > len(following):
            continue
        accepted[i] = v
        last_i = i

    values: dict[int, float | None] = {}
    estimated: dict[int, bool] = {}
    known = [i for i, v in enumerate(accepted) if v is not None]
    for k, i in enumerate(known):
        values[times[i]] = accepted[i]
        if k + 1 < len(known):
            j = known[k + 1]
            for m in range(i + 1, j):
                frac = (times[m] - times[i]) / (times[j] - times[i])
                values[times[m]] = accepted[i] + frac * (accepted[j] - accepted[i])
                estimated[times[m]] = True
    return Counter(values, estimated)
