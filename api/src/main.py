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


@app.middleware("http")
async def add_security_headers(  # noqa: PLR0917 - Starlette が位置引数で呼ぶ
    request: Request, call_next: Callable[[Request], Awaitable[Response]]
) -> Response:
    # web UI と /docs の Swagger UI からは本体を操作できるので、別のサイトのページに埋め込ませない (clickjacking の防止)。
    # web UI の <meta> の CSP では frame-ancestors を指定できないので、ヘッダで付ける。
    # nosniff は、応答を Content-Type と違う種類 (JSON を script など) としてブラウザに解釈させない。
    # Starlette は後に登録した middleware を外側で動かすので、最後に登録し、ほかの middleware が返す応答にも付ける。
    response = await call_next(request)
    response.headers["Content-Security-Policy"] = "frame-ancestors 'none'"
    response.headers["X-Content-Type-Options"] = "nosniff"
    return response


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
