"""PrometheusClient: Prometheus の HTTP API から、/api/metrics が出したセンサー値の推移を読む。"""

import math
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from http import HTTPStatus

import requests
from pydantic import ValidationError

from metrics.exceptions import PrometheusConnectionError, PrometheusError
from metrics.exposition import GAUGES
from metrics.models import History, HistoryPoint, HistoryRange, QueryRangeResponse

# 期間の長さによらず、グラフに描く点を 1 系列あたりこの数にする。
_POINTS = 360
# 各点はその時刻から遡る区間の平均で、区間は点の間隔と同じ長さにする。ただし、scrape の間隔を知らずに各区間が
# sample を含むよう、Prometheus が直近の sample を探す既定の範囲 (lookback delta) より短くしない。
# scrape の間隔がこれより長いと、短い期間の推移は sample の無い区間で途切れる。
_MIN_WINDOW = timedelta(minutes=5)


class PrometheusClient:
    """
    1 つの Prometheus に対する同期クライアント。

    接続を持ち回らないので並行に使える。
    """

    def __init__(self, url: str, *, timeout: int) -> None:
        self.url = url.rstrip("/")
        self._timeout = timeout

    def history(self, span: HistoryRange) -> History:
        """
        今から span だけ遡った期間の推移を読む。

        Raises:
            PrometheusConnectionError: Prometheus へ到達できない。
            PrometheusError: Prometheus がエラーを返した、または応答が query_range の形をしていない。
        """
        end = datetime.now(UTC)
        start = end - span.duration
        step = span.duration // _POINTS
        window = int(max(step, _MIN_WINDOW).total_seconds())
        # 待ち時間の合計を 1 系列分 (timeout まで) に抑えるよう、系列ごとの問い合わせを並列に送る。
        # avg_over_time はメトリクス名を落とすので、1 つの問い合わせで全系列を読むと系列を見分けられない。
        with ThreadPoolExecutor(max_workers=len(GAUGES)) as executor:
            futures = {
                # 同じ本体を job やラベルを変えて scrape し直すと別の系列になるので、max で 1 本にまとめる。
                # 同じ時刻に複数の系列があるのは、同じ本体を二重に scrape しているか、複数台を記録しているとき。
                gauge.field: executor.submit(
                    self._query_range,
                    query=f"max(avg_over_time({gauge.name}[{window}s]))",
                    start=start,
                    end=end,
                    step=step,
                )
                for gauge in GAUGES
            }
            series = {field: future.result() for field, future in futures.items()}
        return History.model_validate(
            {
                "start": start,
                "end": end,
                "step_seconds": int(step.total_seconds()),
                **series,
            }
        )

    def _query_range(
        self,
        *,
        query: str,
        start: datetime,
        end: datetime,
        step: timedelta,
    ) -> list[HistoryPoint]:
        url = f"{self.url}/api/v1/query_range"
        params = {
            "query": query,
            "start": start.timestamp(),
            "end": end.timestamp(),
            "step": step.total_seconds(),
        }
        try:
            resp = requests.get(url, params=params, timeout=self._timeout)
        except requests.RequestException as err:
            raise PrometheusConnectionError(
                f"Cannot reach Prometheus at {self.url}: {err}"
            ) from err
        if not HTTPStatus.OK <= resp.status_code < HTTPStatus.MULTIPLE_CHOICES:
            raise PrometheusError(
                f"HTTP {resp.status_code} from {url}: {resp.text[:200]}"
            )
        try:
            result = QueryRangeResponse.model_validate_json(resp.content).data.result
        except ValidationError as err:
            raise PrometheusError(
                f"Unexpected query_range response from {url}: {resp.text[:200]}"
            ) from err
        # max(...) はラベルの無い 1 系列にまとめるので、値が無ければ 0 系列、あれば 1 系列になる。
        if len(result) > 1:
            raise PrometheusError(
                f"Expected at most one series for {query!r}, got {len(result)}"
            )
        points: list[HistoryPoint] = []
        for series in result:
            for timestamp, text in series.values:
                try:
                    value = float(text)
                except ValueError as err:
                    raise PrometheusError(
                        f"Unexpected sample value {text!r} from {url}"
                    ) from err
                try:
                    time = datetime.fromtimestamp(timestamp, UTC)
                except (OverflowError, OSError, ValueError) as err:
                    raise PrometheusError(
                        f"Unexpected sample timestamp {timestamp!r} from {url}"
                    ) from err
                # JSON で表せない NaN・±Inf は、値の無い時刻として扱う。
                if math.isfinite(value):
                    points.append(HistoryPoint(time=time, value=value))
        return points
