from typing import Annotated

from pydantic import Field, HttpUrl, StringConstraints, field_validator
from pydantic_settings import BaseSettings, NoDecode

# port や scheme を付けた値は Host のホスト名と一致しえないので、設定の誤りとして起動時に拒む。
type HostName = Annotated[
    str, StringConstraints(to_lower=True, pattern=r"^[A-Za-z0-9._-]+$")
]


class Settings(BaseSettings):
    daikin_host: HttpUrl = Field(
        description="空気清浄機の URL (例: http://192.168.1.100)"
    )
    prometheus_url: HttpUrl | None = Field(
        default=None,
        description=(
            "推移グラフの値を読む Prometheus (同じ HTTP API を持つものを含む) の URL "
            "(例: http://prometheus:9090)。この API の /api/metrics を scrape している"
            "ものを指す。未設定なら推移グラフを出さない"
        ),
    )
    timeout: int = Field(
        default=10, gt=0, description="本体と Prometheus への HTTP タイムアウト (秒)"
    )
    allowed_hosts: Annotated[list[HostName], NoDecode] = Field(
        default=[],
        description=(
            "IP アドレスと localhost のほかに受け付ける、このサーバーの URL のホスト名 (`,` 区切り、port と scheme を除く)。"
            "reverse proxy の公開名や、ほかのコンテナから呼ぶときのコンテナ名を書く"
        ),
    )

    @field_validator("allowed_hosts", mode="before")
    @classmethod
    def _split_hosts(cls, value: object) -> object:
        if isinstance(value, str):
            return [host.strip() for host in value.split(",") if host.strip()]
        return value


settings = Settings()
