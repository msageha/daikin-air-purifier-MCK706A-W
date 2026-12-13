"""
別のサイトのページからの操作と埋め込みを防ぐ: 認証が無いので、ブラウザが別のサイトのページから送れる要求で本体を操作させない。

ブラウザは、別のサイトへの JSON の Content-Type の要求を preflight で許可を得てから送る。preflight を経ずに送れるのは
本文が CORS-safelisted な Content-Type (と Content-Type なし) の要求だけなので、サーバーが CORS を許可せず、
そうした本文を要求として受け付けなければ、別のサイトのページは状態を変えられない。
"""

import pytest

from tests import dsiot
from tests.harness import Stack, as_json

_VALID_BODIES: dict[str, object] = {
    "/api/read": {"targets": [dsiot.STATUS]},
    "/api/write": {
        "to": dsiot.STATUS,
        "entity_path": ["e_1002", "e_A002", "p_01"],
        "pv": "00",
        "confirm": True,
    },
    "/api/power": {"on": True},
    "/api/humidify": {"on": True},
    "/api/course": {"course": "smart"},
    "/api/fan-speed": {"fan_speed": "low"},
    "/api/humidity-setting": {"humidity_setting": "low"},
}


@pytest.mark.parametrize(
    "content_type",
    [
        "text/plain",
        "text/plain;charset=UTF-8",
        "application/x-www-form-urlencoded",
        "multipart/form-data; boundary=x",
        None,
    ],
    ids=["text", "text-charset", "form", "multipart", "no-content-type"],
)
@pytest.mark.parametrize("path", list(_VALID_BODIES))
def test_request_a_page_can_send_without_preflight_is_422_and_does_not_reach_the_unit(
    *, stack: Stack, path: str, content_type: str | None
) -> None:
    """JSON として正しい要求でも、preflight を経ずに送れる Content-Type なら JSON として読まない。"""
    stack.unit.reset()

    response = stack.api.post_bytes(
        path, body=as_json(_VALID_BODIES[path]).encode(), content_type=content_type
    )

    assert response.status_code == 422
    assert stack.unit.received == 0


def test_cors_preflight_from_another_site_is_not_allowed(stack: Stack) -> None:
    response = stack.api.request(
        "OPTIONS",
        path="/api/power",
        headers={
            "Origin": "http://attacker.example",
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "content-type",
        },
    )

    assert "access-control-allow-origin" not in response.headers


@pytest.mark.parametrize("path", ["/docs", "/redoc"])
def test_api_docs_page_forbids_being_framed_by_other_pages(
    *, stack: Stack, path: str
) -> None:
    """/docs の Swagger UI からは本体を操作できるので、別のサイトのページに埋め込ませない。"""
    response = stack.api.get(path)

    assert response.status_code == 200
    assert response.headers["content-security-policy"] == "frame-ancestors 'none'"
