import ipaddress
from collections.abc import AsyncGenerator, Awaitable, Callable
from contextlib import asynccontextmanager
from urllib.parse import urlsplit

from fastapi import FastAPI, Request
from fastapi.openapi.docs import get_swagger_ui_html
from fastapi.responses import HTMLResponse, JSONResponse, RedirectResponse, Response

from api import DaikinService, WebFiles, router
from daikin import (
    DaikinClient,
    DaikinConnectionError,
    DaikinError,
    DaikinUnsupportedError,
)
from metrics import PrometheusClient, PrometheusConnectionError, PrometheusError
from settings import settings


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
    service = DaikinService(
        DaikinClient(str(settings.daikin_host), timeout=settings.timeout)
    )
    app.state.daikin = service
    app.state.prometheus = (
        None
        if settings.prometheus_url is None
        else PrometheusClient(str(settings.prometheus_url), timeout=settings.timeout)
    )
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
    # 既定の /docs と /redoc は、版も中身も固定しない CDN の script を API と同じ origin で動かすので使わない。
    # /docs は下の swagger_ui が返し、web UI のビルドに含めた Swagger UI を読む。
    docs_url=None,
    redoc_url=None,
)
app.include_router(router)


def _is_allowed_host(host: str) -> bool:
    try:
        name = urlsplit(f"//{host}").hostname or ""
    except ValueError:
        return False
    if name == "localhost" or name in settings.allowed_hosts:
        return True
    try:
        ipaddress.ip_address(name)
    except ValueError:
        return False
    return True


@app.middleware("http")
async def reject_unknown_hosts(  # noqa: PLR0917 - Starlette が位置引数で呼ぶ
    request: Request, call_next: Callable[[Request], Awaitable[Response]]
) -> Response:
    # DNS rebinding (攻撃者のドメインをこのサーバーの IP アドレスに向ける) では、攻撃者のページがこのサーバーと同じ origin に
    # なり、ブラウザの同一 origin policy も JSON の本文の要求も効かずに本体を操作できる。このとき Host は攻撃者の
    # ドメインになるので、知らない名前を拒む。IP アドレスで開いたページの origin は攻撃者が作れないので、設定なしで受け付ける。
    # Starlette の TrustedHostMiddleware は、IP アドレスをまとめて許可できないので使わない。
    # request.url は、Host が不正なときに server の IP アドレスで組み立てられるので使わない。
    host = request.headers.get("host", "")
    if not _is_allowed_host(host):
        return JSONResponse(
            status_code=400,
            content={
                "detail": f"host {host!r} is not an IP address, localhost or a name in ALLOWED_HOSTS"
            },
        )
    return await call_next(request)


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


@app.exception_handler(PrometheusConnectionError)
async def prometheus_connection_error_handler(
    _: Request, exc: PrometheusConnectionError
) -> JSONResponse:
    return JSONResponse(status_code=504, content={"detail": str(exc)})


@app.exception_handler(PrometheusError)
async def prometheus_error_handler(_: Request, exc: PrometheusError) -> JSONResponse:
    return JSONResponse(status_code=502, content={"detail": str(exc)})


app.mount("/static", WebFiles())


@app.get("/", include_in_schema=False)
async def root() -> RedirectResponse:
    return RedirectResponse("/static/")


# FastAPI の既定の /docs と同じく HEAD も受ける。
@app.api_route("/docs", methods=["GET", "HEAD"], include_in_schema=False)
async def swagger_ui() -> HTMLResponse:
    return get_swagger_ui_html(
        openapi_url="/openapi.json",
        title=f"{app.title} - Swagger UI",
        swagger_js_url="/static/swagger-ui/swagger-ui-bundle.js",
        swagger_css_url="/static/swagger-ui/swagger-ui.css",
        swagger_favicon_url="/static/favicon.svg",
    )
