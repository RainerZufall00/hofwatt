"""Hofwatt – lesende Web-Oberfläche über VictoriaMetrics."""

from contextlib import asynccontextmanager
from datetime import date
from pathlib import Path

import httpx
from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from .config import load_settings
from .periods import UNITS, local
from .service import Service
from .vm import VM, VMError

STATIC = Path(__file__).parent.parent / "static"


@asynccontextmanager
async def lifespan(app: FastAPI):
    settings = load_settings()
    async with httpx.AsyncClient(timeout=30) as client:
        app.state.service = Service(VM(settings.vm_url, client), settings)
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
    svc = service(request)
    return await svc.overview(unit, date_ or local(svc.now()).date())


@app.get("/api/live")
async def live(request: Request):
    return await service(request).live()


@app.get("/api/akku")
async def akku(request: Request):
    return await service(request).akku()


@app.get("/healthz")
async def healthz():
    return {"ok": True}


app.mount("/", StaticFiles(directory=STATIC, html=True), name="static")
