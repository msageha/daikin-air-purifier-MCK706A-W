"""
本文を受け取る全 endpoint の共通の検証: 要求として読めない本文は、本体に送らずに 422 にする。

認証が無いので、別のサイトのページから状態を変えさせないことも、この検証に頼る。ブラウザは、別のサイトへの
JSON の Content-Type の要求を preflight で許可を得てから送り、このサーバーは CORS を許可しない。preflight を
経ずに送れるのは本文が CORS-safelisted な Content-Type (と Content-Type なし) の要求だけなので、そうした本文を
JSON として読まなければ、別のサイトのページは状態を変えられない。
"""

import json

import pytest

from tests import dsiot
from tests.harness import Stack

# 本文を受け取る全 endpoint と、それぞれが受け付ける本文。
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
    "/api/humidity-setting": {"humidity_setting": "low", "course": "manual"},
}
_paths = pytest.mark.parametrize("path", list(_VALID_BODIES))


def test_every_post_endpoint_requires_a_json_body(stack: Stack) -> None:
    """本文の無い POST は別のサイトから送れるので、OpenAPI に載る POST は全て JSON の本文を必須にし、この検証の対象にする。"""
    paths = stack.api.get("/openapi.json").json()["paths"]
    post_bodies = {
        path: operations["post"].get("requestBody", {})
        for path, operations in paths.items()
        if "post" in operations
    }

    assert set(post_bodies) == set(_VALID_BODIES)
    for body in post_bodies.values():
        assert body.get("required") is True
        assert list(body.get("content", {})) == ["application/json"]


@pytest.mark.parametrize(
    "body",
    [b"", b"not json", b"[]", b'"on"', b'{"on": NaN, "course": NaN}'],
    ids=["empty", "not-json", "array", "string", "nan-fields"],
)
@_paths
def test_body_that_is_not_a_valid_request_is_422(
    *, stack: Stack, path: str, body: bytes
) -> None:
    """JSON でない本文・object でない本文・項目が JSON の値でない (NaN) 本文。"""
    stack.unit.reset()

    response = stack.api.post_bytes(path, body=body)

    assert response.status_code == 422
    assert stack.unit.received == 0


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
@_paths
def test_body_a_page_can_send_without_preflight_is_422(
    *, stack: Stack, path: str, content_type: str | None
) -> None:
    """JSON として正しい本文でも、preflight を経ずに送れる Content-Type なら JSON として読まない。"""
    stack.unit.reset()

    response = stack.api.post_bytes(
        path,
        body=json.dumps(_VALID_BODIES[path]).encode(),
        content_type=content_type,
    )

    assert response.status_code == 422
    assert stack.unit.received == 0


@pytest.mark.parametrize(
    ("path", "body"),
    [
        ("/api/read", rb'{"targets": ["/dsiot/edge\ud800.adp_i"]}'),
        (
            "/api/write",
            rb'{"to": "/dsiot/edge\ud800.adp_i", "entity_path": ["p_01"], "pv": "00", "confirm": true}',
        ),
    ],
    ids=["read", "write"],
)
def test_address_that_is_not_valid_unicode_is_422(
    *, stack: Stack, path: str, body: bytes
) -> None:
    """JSON の構文は孤立した surrogate を通すが、UTF-8 で表せない文字列はアドレスとして受け付けない。"""
    stack.unit.reset()

    response = stack.api.post_bytes(path, body=body)

    assert response.status_code == 422
    assert stack.unit.received == 0


def test_rejected_value_is_reported_in_the_422_detail(stack: Stack) -> None:
    """JSON にできる入力値は、FastAPI の既定の 422 と同じく detail の input に入る。"""
    stack.unit.reset()

    response = stack.api.post("/api/course", json={"course": "unknown"})

    assert response.status_code == 422
    assert [e.get("input") for e in response.json()["detail"]] == ["unknown"]
