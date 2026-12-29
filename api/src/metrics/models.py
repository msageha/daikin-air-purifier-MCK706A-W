"""
推移の応答モデルと、Prometheus の HTTP API の応答の形。

History は PrometheusClient が返す値で、FastAPI の応答にそのまま使える。
QueryRangeResponse・QueryErrorResponse は Prometheus の /api/v1/query_range の成功・失敗の応答の形で、
PrometheusClient が応答の検証に使う。
"""

from datetime import timedelta
from enum import StrEnum
from typing import Literal

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field


class HistoryRange(StrEnum):
    """推移を読む期間 (今から遡る長さ)。"""

    HOURS_6 = "6h"
    HOURS_24 = "24h"
    DAYS_7 = "7d"
    DAYS_30 = "30d"

    @property
    def duration(self) -> timedelta:
        return _DURATIONS[self]


_DURATIONS = {
    HistoryRange.HOURS_6: timedelta(hours=6),
    HistoryRange.HOURS_24: timedelta(hours=24),
    HistoryRange.DAYS_7: timedelta(days=7),
    HistoryRange.DAYS_30: timedelta(days=30),
}


class _ResponseModel(BaseModel):
    # OpenAPI の応答の schema でも全項目を必須にする。
    model_config = ConfigDict(json_schema_serialization_defaults_required=True)


class HistoryPoint(_ResponseModel):
    time: AwareDatetime = Field(description="時刻 (UTC)")
    value: float = Field(description="この時刻までの区間の平均")


class History(_ResponseModel):
    """
    センサー値の推移。各項目は時刻の昇順の点の並び。

    Prometheus に値が無い時刻 (本体やこの API が止まっていた間・Prometheus の保持期間より前) は点を含まない。
    """

    start: AwareDatetime = Field(description="期間の始まり (UTC)")
    end: AwareDatetime = Field(
        description="期間の終わり (UTC)。点を置く時刻のうち、今以前で最も新しいもの"
    )
    step_seconds: int = Field(
        description="点の間隔 (秒)。隣り合う点がこれより離れていれば、その間は値が無い"
    )
    temperature_c: list[HistoryPoint] = Field(description="室温 (℃)")
    humidity_pct: list[HistoryPoint] = Field(description="相対湿度 (%)")
    pm25_level: list[HistoryPoint] = Field(
        description="PM2.5 の汚れレベル (0 = きれい 〜 5)"
    )
    dust_level: list[HistoryPoint] = Field(
        description="ホコリの汚れレベル (0 = きれい 〜 5)"
    )
    odor_level: list[HistoryPoint] = Field(
        description="ニオイの強さレベル (0 = なし 〜 5)"
    )


class _MatrixSeries(BaseModel):
    metric: dict[str, str]
    # Prometheus は [UNIX 時刻 (秒), 値の文字列] で返し、pydantic が時刻と float に変換する。値は NaN・±Inf のこともある。
    values: list[tuple[AwareDatetime, float]]


class _MatrixData(BaseModel):
    result_type: Literal["matrix"] = Field(alias="resultType")
    result: list[_MatrixSeries]


class QueryRangeResponse(BaseModel):
    """/api/v1/query_range の成功の応答 (https://prometheus.io/docs/prometheus/latest/querying/api/)。"""

    status: Literal["success"]
    data: _MatrixData


class QueryErrorResponse(BaseModel):
    """/api/v1/query_range の失敗の応答。"""

    status: Literal["error"]
    error_type: str = Field(alias="errorType")
    error: str
