from __future__ import annotations

import asyncio
import logging
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from .config import check_production_settings, settings
from .db import init_db, session_scope
from .ml.registry import ensure_model
from .redaction import install_log_redaction
from .routers import auth, calls, incidents, misc
from .security import client_ip, general_limiter
from .state import hub

install_log_redaction()
log = logging.getLogger("jeevanvaani")
MAX_BODY = 64 * 1024


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    check_production_settings()
    install_log_redaction()  # uvicorn adds its handlers after import
    hub.bind(asyncio.get_running_loop())
    init_db()
    with session_scope() as db:
        ensure_model(db)
    yield


dev = settings.app_env == "dev"
app = FastAPI(title="JeevanVaani API", version="1.0.0", lifespan=lifespan, docs_url="/docs" if dev else None,
              redoc_url=None, openapi_url="/openapi.json" if dev else None)


def too_big(request: Request) -> bool:
    if request.method != "POST" or request.url.path.endswith("/audio"):  # audio has its own 5 MB cap
        return False
    length = request.headers.get("content-length", "0")
    return "transfer-encoding" in request.headers or not length.isdigit() or int(length) > MAX_BODY


@app.middleware("http")
async def guard(request: Request, call_next: Callable[[Request], Awaitable[Response]]) -> Response:
    if not general_limiter.allow(client_ip(request)):
        response: Response = JSONResponse({"detail": "Too many requests. Wait a minute."}, 429)
    elif too_big(request):
        response = JSONResponse({"detail": "Request body is too large"}, 413)
    else:
        response = await call_next(request)
    h = response.headers
    h["X-Content-Type-Options"] = "nosniff"
    h["X-Frame-Options"] = "DENY"
    h["Referrer-Policy"] = "no-referrer"
    h["Cache-Control"] = "no-store"
    h["Permissions-Policy"] = "camera=(), geolocation=(), microphone=()"
    if not request.url.path.startswith("/docs"):
        h["Content-Security-Policy"] = "default-src 'none'; frame-ancestors 'none'"
    if not dev:
        h["Strict-Transport-Security"] = "max-age=31536000"
    return response


# Added last, so it wraps the guard and even 429 and 413 answers carry CORS headers.
app.add_middleware(CORSMiddleware, allow_origins=settings.cors_origins, allow_methods=["GET", "POST"],
                   allow_headers=["Authorization", "Content-Type"], max_age=600)

for module in (auth, calls, incidents, misc):
    app.include_router(module.router)
