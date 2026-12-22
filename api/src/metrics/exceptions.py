class PrometheusError(Exception):
    """Prometheus との通信・応答の失敗。"""


class PrometheusConnectionError(PrometheusError):
    """Prometheus へ到達できない (タイムアウト・接続拒否など)。"""
