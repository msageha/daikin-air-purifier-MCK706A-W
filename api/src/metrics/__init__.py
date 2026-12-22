"""
この API が出す Prometheus のメトリクスと、それを Prometheus から読み戻す推移。FastAPI 層には依存しない。

メトリクスの名前と意味はこのパッケージが決める。推移は、/api/metrics を scrape している Prometheus に
その名前で問い合わせて読むので、Prometheus 側の設定 (job・ラベル・exporter) には依存しない。
"""

from metrics.client import PrometheusClient
from metrics.exceptions import PrometheusConnectionError, PrometheusError
from metrics.exposition import CONTENT_TYPE, render
from metrics.models import History, HistoryPoint, HistoryRange

__all__ = [
    "CONTENT_TYPE",
    "History",
    "HistoryPoint",
    "HistoryRange",
    "PrometheusClient",
    "PrometheusConnectionError",
    "PrometheusError",
    "render",
]
