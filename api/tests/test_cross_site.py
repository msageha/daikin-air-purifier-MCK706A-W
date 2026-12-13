"""
別のサイトのページからの操作と埋め込みを防ぐ: 認証が無いので、別のサイトのページから本体を操作させない。

preflight を経ずに送れる本文を受け付けないことは、test_request_bodies.py で確かめる。
"""

from tests.harness import Stack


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
