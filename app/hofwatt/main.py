"""Hofwatt – lesende Web-Oberfläche über VictoriaMetrics."""

import asyncio
import hmac
import time
from contextlib import asynccontextmanager
from datetime import date
from pathlib import Path

import httpx
from fastapi import Body, FastAPI, HTTPException, Query, Request
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from . import store
from .config import load_settings, with_editable
from .periods import UNITS, local
from .service import Service
from .vm import VM, VMError

STATIC = Path(__file__).parent.parent / "static"
PIN_MAX_FAILS = 10  # so viele falsche PINs …
PIN_WINDOW = 600  # … innerhalb dieser Sekunden sperren das Speichern bis zum Ablauf


@asynccontextmanager
async def lifespan(app: FastAPI):
    settings = load_settings()
    async with httpx.AsyncClient(timeout=30) as client:
        app.state.service = Service(VM(settings.vm_url, client), settings)
        app.state.pin_fails = []
        app.state.settings_lock = asyncio.Lock()
        yield


app = FastAPI(title="Hofwatt", lifespan=lifespan, docs_url=None, redoc_url=None)
app.add_middleware(GZipMiddleware, minimum_size=1000)


@app.middleware("http")
async def no_stale_files(request: Request, call_next):
    # Nach einem Update sollen Handy und Tablet sofort die neue Version laden (Revalidierung per ETag)
    response = await call_next(request)
    response.headers.setdefault("Cache-Control", "no-cache")
    return response


@app.exception_handler(VMError)
async def vm_unavailable(request: Request, exc: VMError):
    return JSONResponse({"detail": "Die Datenbank ist gerade nicht erreichbar."}, status_code=503)


def service(request: Request) -> Service:
    return request.app.state.service


@app.get("/api/overview")
async def overview(request: Request, unit: str = Query("day"), date_: date | None = Query(None, alias="date")):
    if unit not in UNITS:
        raise HTTPException(400, "unit muss day, week, month oder year sein")
    if date_ and date_.year < 1971:  # davor gibt es keine Zeitstempel, die die Datenbank versteht
        raise HTTPException(400, "date liegt zu weit in der Vergangenheit")
    svc = service(request)
    return await svc.overview(unit, date_ or local(svc.now()).date())


@app.get("/api/live")
async def live(request: Request):
    return await service(request).live()


@app.get("/api/akku")
async def akku(request: Request):
    return await service(request).akku()


# ---------- Einstellungen: ansehen für alle, ändern nur mit PIN ----------

async def settings_payload(svc: Service) -> dict:
    s = svc.s
    path = s.settings_path
    return {
        "ueberwachung": await svc.alerts(),
        "editable": s.editable.model_dump(mode="json"),
        "fixed": {
            "faktor": s.factors,
            "leistung_invertiert": sorted(s.inverted_power),
            "max_kw": s.max_kw,
            "datei": str(path),
            "loeschen_offen": await svc.vm.delete_unprotected(),
        },
        "saved_at": int(path.stat().st_mtime) if path.exists() else None,
        "pin_set": bool(s.pin),
    }


async def require_pin(request: Request) -> None:
    svc, state = service(request), request.app.state
    if not svc.s.pin:
        raise HTTPException(403, "Ändern ist ausgeschaltet: Es ist keine PIN gesetzt, oder sie steht noch auf „bitte-aendern“ (NAS: HOFWATT_EINSTELLUNGEN_PIN in der Docker-Konfiguration, Home Assistant: Add-on Hofwatt → Konfiguration).")
    now = time.monotonic()
    state.pin_fails = [t for t in state.pin_fails if now - t < PIN_WINDOW]
    if len(state.pin_fails) >= PIN_MAX_FAILS:
        raise HTTPException(429, "Zu viele falsche PINs. Bitte in 10 Minuten erneut versuchen.")
    given = request.headers.get("x-hofwatt-pin", "").strip()
    if not hmac.compare_digest(given.encode(), svc.s.pin.encode()):
        state.pin_fails.append(now)
        await asyncio.sleep(1)
        raise HTTPException(403, "Die PIN stimmt nicht.")


@app.get("/api/settings")
async def get_settings(request: Request):
    return await settings_payload(service(request))


@app.post("/api/settings/pin", status_code=204)
async def check_pin(request: Request):
    await require_pin(request)


@app.put("/api/settings")
async def put_settings(request: Request, body: dict = Body(...)):
    await require_pin(request)
    svc = service(request)
    try:
        editable = store.parse(body)
        store.check_for_save(editable, svc.now())
    except store.SettingsError as e:
        return JSONResponse({"detail": "Bitte die markierten Angaben prüfen.", "errors": e.errors}, status_code=422)
    async with request.app.state.settings_lock:
        settings = with_editable(svc.s, editable)
        store.save(settings.settings_path, editable)
        svc.apply(settings)
    return await settings_payload(svc)


@app.get("/healthz")
async def healthz():
    return {"ok": True}


app.mount("/", StaticFiles(directory=STATIC, html=True), name="static")
