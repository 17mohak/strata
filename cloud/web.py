"""The HTTP side: who may ask, how much they may send, and which answer belongs to which problem."""
from __future__ import annotations

import os
import shutil
import tempfile
import time
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response
from starlette.background import BackgroundTask

from . import config
from .audio import Rejected
from .ledger import LedgerUnavailable, OverBudget, next_month
from .service import Busy, Gone, Service


class TooLarge(Exception):
    """More bytes than one song may have."""


def create_app(service: Service, origins: tuple[str, ...]) -> FastAPI:
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)

    def refuse(status: int, code: str, **more) -> JSONResponse:
        return JSONResponse({"error": code, **more}, status, headers={"Cache-Control": "no-store"})

    # One table, so that no error can leave as a bare 500 with details in it.
    app.exception_handler(Gone)(lambda request, error: refuse(404, "gone"))
    app.exception_handler(Rejected)(lambda request, error: refuse(422, error.code))
    app.exception_handler(TooLarge)(lambda request, error: refuse(413, "too-large"))
    app.exception_handler(OverBudget)(lambda request, error: refuse(402, "out-of-credit", until=next_month(time.time())))
    app.exception_handler(LedgerUnavailable)(lambda request, error: refuse(503, "unavailable"))

    @app.exception_handler(Busy)
    def busy(request: Request, error: Busy) -> JSONResponse:
        answer = refuse(429, "too-many")
        answer.headers["Retry-After"] = str(error.wait)
        return answer

    @app.middleware("http")
    async def known_sites_only(request: Request, call_next):
        # CORS only stops browsers from reading answers. This stops other sites from starting jobs at all.
        # A program can still forge the header, which is what the rate limit and the budget are for.
        if request.headers.get("origin") not in origins:
            return refuse(403, "origin")
        return await call_next(request)

    # Added last, so it runs first and also answers the browser's preflight questions.
    app.add_middleware(CORSMiddleware, allow_origins=list(origins), allow_methods=["GET", "POST", "DELETE"],
                       allow_headers=["Content-Type"], expose_headers=["Retry-After"], max_age=600)

    def address(request: Request) -> str:
        return request.client.host if request.client else "unknown"

    @app.get("/")
    def availability(request: Request) -> JSONResponse:
        return JSONResponse(service.availability(address(request)), headers={"Cache-Control": "no-store"})

    @app.post("/jobs/{job}", status_code=202)
    async def submit(job: str, request: Request) -> dict:
        try:
            announced = int(request.headers.get("content-length", 0))
        except ValueError:
            announced = 0
        if announced > config.MAX_BYTES:
            raise TooLarge
        await run_in_threadpool(service.admit, address(request))
        with tempfile.TemporaryDirectory() as folder:
            upload = Path(folder) / "upload"
            with upload.open("wb") as file:
                size = 0
                async for chunk in request.stream():
                    size += len(chunk)
                    # The announced size is a claim too, so the bytes are counted as they come in.
                    if size > config.MAX_BYTES:
                        raise TooLarge
                    file.write(chunk)
            return await run_in_threadpool(service.submit, job, upload)

    @app.get("/jobs/{job}")
    def status(job: str) -> JSONResponse:
        return JSONResponse(service.status(job), headers={"Cache-Control": "no-store"})

    @app.get("/jobs/{job}/{stem}.flac")
    def stem(job: str, stem: str) -> FileResponse:
        source = service.stem(job, stem)
        # Sent from a copy. Modal cannot refresh the shared folder while a file in it is open, and a slow download
        # would keep it open for minutes.
        handle, copy = tempfile.mkstemp(suffix=".flac")
        os.close(handle)
        shutil.copyfile(source, copy)
        return FileResponse(copy, media_type="audio/flac", headers={"Cache-Control": "no-store"}, background=BackgroundTask(os.unlink, copy))

    @app.delete("/jobs/{job}", status_code=204)
    def delete(job: str) -> Response:
        service.delete(job)
        return Response(status_code=204)

    return app
