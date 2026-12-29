"""
別のサイトのページからの読み取り・操作・埋め込みを防ぐ: 認証が無いので、別のサイトのページに本体の状態を読ませず、操作もさせない。

preflight を経ずに送れる本文を受け付けないことは、test_request_bodies.py で確かめる。
"""

from pathlib import Path

import pytest
from hypothesis import given, strategies as st

from tests.harness import Stack, run_api

_ip_hosts = st.builds(
    lambda address, port: address + port,
    st.ip_addresses(v=4).map(str) | st.ip_addresses(v=6).map("[{}]".format),
    st.just("") | st.integers(0, 65535).map(":{}".format),
)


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


def test_api_docs_page_forbids_being_framed_by_other_pages(stack: Stack) -> None:
    """/docs の Swagger UI からは本体を操作できるので、別のサイトのページに埋め込ませない。"""
    response = stack.api.get("/docs")

    assert response.status_code == 200
    assert response.headers["content-security-policy"] == "frame-ancestors 'none'"


@pytest.mark.parametrize(
    "host",
    [
        "rebinding.example",
        "rebinding.example:8000",
        "127.0.0.1.rebinding.example",
        "localhost.rebinding.example",
    ],
)
def test_page_on_unknown_host_name_cannot_read_or_operate(
    *, stack: Stack, host: str
) -> None:
    stack.unit.reset()
    paths = stack.api.get("/openapi.json").json()["paths"]
    get_paths = [path for path, operations in paths.items() if "get" in operations]

    reads = {
        path: stack.api.request("GET", path=path, headers={"Host": host}).status_code
        for path in get_paths
    }
    # DNS rebinding では、ページの origin と要求先の Host がどちらも攻撃者のドメインになる。
    # ブラウザは、同じ origin への GET には Origin を付けない。
    operation = stack.api.request(
        "POST",
        path="/api/power",
        json={"on": True},
        headers={"Host": host, "Origin": f"http://{host}"},
    )

    assert reads == dict.fromkeys(get_paths, 400)
    assert operation.status_code == 400
    assert host in operation.json()["detail"]
    assert stack.unit.received == 0


@given(host=_ip_hosts)
def test_ip_address_is_accepted_without_settings(*, stack: Stack, host: str) -> None:
    stack.unit.reset()

    response = stack.api.request("GET", path="/api/health", headers={"Host": host})

    assert response.status_code == 200


@pytest.mark.parametrize("host", ["localhost", "localhost:8000"])
def test_localhost_is_accepted_without_settings(*, stack: Stack, host: str) -> None:
    stack.unit.reset()

    response = stack.api.request("GET", path="/api/health", headers={"Host": host})

    assert response.status_code == 200


def test_only_names_in_allowed_hosts_are_accepted(tmp_path: Path) -> None:
    env = {
        "DAIKIN_HOST": "http://127.0.0.1",
        "ALLOWED_HOSTS": "Daikin.local,daikin-api",
    }
    # ホスト名は大文字と小文字を区別しない (RFC 9110 4.2.3)。
    expected = {
        "daikin.local": 200,
        "DAIKIN.LOCAL:8000": 200,
        "daikin-api:8000": 200,
        "localhost:8000": 200,
        "127.0.0.1:8000": 200,
        "daikin": 400,
        "other.local": 400,
        "sub.daikin.local": 400,
        "daikin.local.rebinding.example": 400,
    }

    with run_api(env=env, log_path=tmp_path / "uvicorn.log") as api:
        actual = {
            host: api.request(
                "GET", path="/api/health", headers={"Host": host}
            ).status_code
            for host in expected
        }

    assert actual == expected
