"""
API の文書: /docs の Swagger UI は、版も中身も固定しない CDN の script を API と同じ origin で動かさない。

Swagger UI の script と CSS は web UI の build に含めたもの (/static/swagger-ui/) だけを読む。それらが image に入って
取れることは、web を build した image で `mise run check-image` が確かめる。
"""

from html.parser import HTMLParser
from typing import override

from tests.harness import Stack


class _LoadedUrls(HTMLParser):
    """HTML が読む script と stylesheet の URL。"""

    def __init__(self) -> None:
        super().__init__()
        self.scripts: list[str] = []
        self.stylesheets: list[str] = []

    @override
    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        attributes = dict(attrs)
        if tag == "script" and (src := attributes.get("src")) is not None:
            self.scripts.append(src)
        if (
            tag == "link"
            and attributes.get("rel") == "stylesheet"
            and (href := attributes.get("href")) is not None
        ):
            self.stylesheets.append(href)


def test_api_docs_page_loads_swagger_ui_only_from_the_web_ui_build(
    stack: Stack,
) -> None:
    response = stack.api.get("/docs")
    urls = _LoadedUrls()
    urls.feed(response.text)

    assert response.status_code == 200
    assert urls.scripts
    assert urls.stylesheets
    for url in [*urls.scripts, *urls.stylesheets]:
        assert url.startswith("/static/swagger-ui/"), url


def test_redoc_is_not_served(stack: Stack) -> None:
    assert stack.api.get("/redoc").status_code == 404
