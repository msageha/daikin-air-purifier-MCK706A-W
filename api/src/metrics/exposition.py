"""/api/metrics が返す Prometheus のメトリクスの定義と、text format への変換。"""

from typing import NamedTuple

from daikin import AirStatus

# Prometheus の text format (0.0.4)。
CONTENT_TYPE = "text/plain; version=0.0.4; charset=utf-8"


class Gauge(NamedTuple):
    """1 つのセンサー値のメトリクス。field は AirStatus と History で同じ名前のフィールド。"""

    field: str
    name: str
    description: str


GAUGES = (
    Gauge("temperature_c", "daikin_temperature_celsius", "空気清浄機が測った室温 (℃)"),
    Gauge("humidity_pct", "daikin_humidity_percent", "空気清浄機が測った相対湿度 (%)"),
    Gauge("pm25_level", "daikin_pm25_level", "PM2.5 の汚れの段階 (0 = きれい 〜 5)"),
    Gauge("dust_level", "daikin_dust_level", "ホコリの汚れの段階 (0 = きれい 〜 5)"),
    Gauge("odor_level", "daikin_odor_level", "ニオイの強さの段階 (0 = なし 〜 5)"),
)


def render(status: AirStatus) -> str:
    """status のセンサー値を text format にする。本体が値を返さなかったメトリクスは sample を出さない。"""
    blocks: list[str] = []
    for gauge in GAUGES:
        value = getattr(status, gauge.field)
        sample = "" if value is None else f"{gauge.name} {value}\n"
        blocks.append(
            f"# HELP {gauge.name} {gauge.description}\n"
            f"# TYPE {gauge.name} gauge\n"
            f"{sample}"
        )
    return "".join(blocks)
