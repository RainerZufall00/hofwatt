"""Lesender Zugriff auf die VictoriaMetrics-HTTP-API."""

import httpx

MAX_POINTS = 20000  # VictoriaMetrics erlaubt standardmäßig 30.000 Punkte pro Reihe und Abfrage


class VMError(Exception):
    pass


def _key(metric: dict) -> tuple:
    return tuple(sorted(metric.items()))


class VM:
    def __init__(self, url: str, client: httpx.AsyncClient | None = None):
        self.url = url
        self.client = client or httpx.AsyncClient(timeout=30)

    async def _get(self, path: str, params: dict) -> list[dict]:
        try:
            r = await self.client.get(self.url + path, params=params)
            r.raise_for_status()
        except httpx.HTTPError as e:
            raise VMError(f"VictoriaMetrics nicht erreichbar: {e}") from e
        return r.json()["data"]["result"]

    async def instant(self, query: str, ts: int | None = None) -> list[tuple[dict, float]]:
        params = {"query": query}
        if ts is not None:
            params["time"] = ts
        return [(s["metric"], float(s["value"][1])) for s in await self._get("/api/v1/query", params)]

    async def range(self, query: str, start: int, end: int, step: int) -> list[tuple[dict, dict[int, float]]]:
        """Reihen als {Zeit: Wert}; lange Zeiträume werden in Teilabfragen zerlegt."""
        merged: dict[tuple, tuple[dict, dict[int, float]]] = {}
        chunk = step * MAX_POINTS
        t = start
        while t <= end:
            t_end = min(end, t + chunk - step)
            for s in await self._get("/api/v1/query_range", {"query": query, "start": t, "end": t_end, "step": f"{step}s"}):
                entry = merged.setdefault(_key(s["metric"]), (s["metric"], {}))
                entry[1].update((int(ts), float(v)) for ts, v in s["values"])
            t = t_end + step
        return list(merged.values())
