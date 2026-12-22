from pydantic import Field, HttpUrl
from pydantic_settings import BaseSettings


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


settings = Settings()
