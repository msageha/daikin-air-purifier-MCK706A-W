from collections.abc import AsyncGenerator, Awaitable, Callable
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, RedirectResponse, Response

from api import DaikinService, WebFiles, router
from daikin import (
    DaikinClient,
    DaikinConnectionError,
    DaikinError,
    DaikinUnsupportedError,
)
from settings import settings


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
    service = DaikinService(
        DaikinClient(str(settings.daikin_host), timeout=settings.timeout)
    )
    app.state.daikin = service
    try:
        yield
    finally:
        await service.run(service.client.close)


app = FastAPI(
    title="Daikin MCK706A API",
    version="0.1.0",
    description=(
        "Daikin MCK706A 空気清浄機のローカル dsiot API をラップした監視・操作 API。"
    ),
    lifespan=lifespan,
)
app.include_router(router)

_SAFE_METHODS = frozenset({"GET", "HEAD", "OPTIONS"})


@app.middleware("http")
async def reject_cross_origin_writes(  # noqa: PLR0917 - Starlette が位置引数で呼ぶ
    request: Request, call_next: Callable[[Request], Awaitable[Response]]
) -> Response:
    # 本文の無い POST は CORS の preflight を経ないので、ブラウザは別のサイトのページからも送り、
    # 認証が無いのでそれだけで本体を操作できる (CSRF。JSON の本文は Content-Type が JSON でないと受け付けない
    # ので preflight で止まる)。ブラウザは GET・HEAD 以外の要求に Origin を付けるので、要求先 (Host) と違う
    # origin からの状態を変える要求を拒む。Sec-Fetch-Site は平文 HTTP の LAN のアドレスへは付かないので使わない。
    # curl などのブラウザ以外の client は Origin を付けないので影響しない。
    origin = request.headers.get("origin")
    if (
        request.method not in _SAFE_METHODS
        and origin is not None
        # Origin は scheme://host[:port] だけの形なので、解析せずに host[:port] を取り出して比べる
        # (解析できない値も一致しないものとして拒む)。
        and origin.partition("://")[2] != request.headers.get("host")
    ):
        return JSONResponse(
            status_code=403,
            content={
                "detail": f"requests from origin {origin!r} that change state are not allowed"
            },
        )
    return await call_next(request)


@app.exception_handler(DaikinConnectionError)
async def connection_error_handler(
    _: Request, exc: DaikinConnectionError
) -> JSONResponse:
    return JSONResponse(status_code=504, content={"detail": str(exc)})


@app.exception_handler(DaikinUnsupportedError)
async def unsupported_error_handler(
    _: Request, exc: DaikinUnsupportedError
) -> JSONResponse:
    return JSONResponse(status_code=409, content={"detail": str(exc)})


@app.exception_handler(DaikinError)
async def daikin_error_handler(_: Request, exc: DaikinError) -> JSONResponse:
    return JSONResponse(status_code=502, content={"detail": str(exc), "rsc": exc.rsc})


app.mount("/static", WebFiles())


@app.get("/", include_in_schema=False)
async def root() -> RedirectResponse:
    return RedirectResponse("/static/")
