"""
e2e テストの実行環境: dsiot の multireq を話す fake の空気清浄機、推移の記録を返す fake の Prometheus と、それらに接続した API サーバー。

fake は docs/dsiot.md「リクエストとレスポンス」の形 (`POST /dsiot/multireq` の `requests` 配列、op=2 の読み取り・op=3 の書き込み、
`rsc` の結果コード) で応答し、書き込みを自分のプロパティツリーに反映する。実機と同じく `md.mx` の範囲外の値も
拒否せずに保存する。
"""

import bisect
import copy
import json
import math
import os
import re
import signal
import subprocess
import sys
import threading
import time
from collections.abc import Generator, Mapping, Sequence
from contextlib import contextmanager, suppress
from dataclasses import dataclass
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, NamedTuple, override
from urllib.parse import parse_qs, urlsplit

import requests

from tests.dsiot import mck706a_containers

_PROJECT_ROOT = Path(__file__).resolve().parents[1]
_MULTIREQ = "/dsiot/multireq"
_OP_READ = 2
_OP_WRITE = 3
_RSC_READ_OK = 2000
# MCK706A は書き込みの成功に 2004 を返す。
_RSC_WRITE_OK = 2004
_RSC_BAD_PARAMETER = 4000
_RSC_NOT_FOUND = 4041
_PT_CONTAINER = 1
# 実機で受け付けを確かめた、書き込み本文のリーフの pt (docs/dsiot.md「リクエストとレスポンス」)。
_PT_WRITE_LEAF = 3


class HttpReply(NamedTuple):
    """fake が返す HTTP 応答そのもの。"""

    status: int
    content_type: str
    body: bytes

    @classmethod
    def json(cls, value: object, *, status: int = 200) -> HttpReply:
        return cls(status, "application/json", json.dumps(value).encode())


@dataclass(frozen=True)
class Write:
    """本体が受けた書き込み。path はコンテナ直下からリーフまでのプロパティ名を / で繋いだもの。"""

    to: str
    path: str
    pv: str


class FakeUnit:
    """
    1 台の MCK706A を模した HTTP サーバー。

    `containers` (アドレス → プロパティツリー) を読み取りに返し、書き込みをそのツリーのリーフに反映する。
    `read_rsc` に登録したアドレスの読み取りと、`write_rsc` を設定したときの書き込みはその rsc を返す。
    `reply` を設定すると、すべての multireq に、要求を解釈せずその HTTP 応答を返す。
    """

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._released = threading.Event()
        self._server = ThreadingHTTPServer(("127.0.0.1", 0), self._handler_class())
        self._server.daemon_threads = True
        self.url = f"http://127.0.0.1:{self._server.server_port}"
        self.containers: dict[str, dict[str, Any]] = {}
        self.read_rsc: dict[str, object] = {}
        self.write_rsc: object = None
        self.reply: HttpReply | None = None
        self.reachable = True
        self._reads: list[str] = []
        self._writes: list[Write] = []
        self._received = 0
        self._in_flight = 0
        self._max_in_flight = 0
        self.reset()

    @classmethod
    @contextmanager
    def serve(cls) -> Generator[FakeUnit]:
        unit = cls()
        thread = threading.Thread(target=unit._server.serve_forever, daemon=True)
        thread.start()
        try:
            yield unit
        finally:
            unit._released.set()
            unit._server.shutdown()
            unit._server.server_close()

    def reset(self) -> None:
        """状態 (プロパティツリー・登録した応答・記録) を初期状態の MCK706A に戻す。"""
        with self._lock:
            self.containers = mck706a_containers()
            self.read_rsc = {}
            self.write_rsc = None
            self.reply = None
            self.reachable = True
            self._reads = []
            self._writes = []
            self._received = 0
            self._max_in_flight = 0
        self._released.set()

    @contextmanager
    def hold(self) -> Generator[None]:
        """抜けるまで、届いた multireq に応答しない (通信中の状態を作る)。"""
        self._released.clear()
        try:
            yield
        finally:
            self._released.set()

    def wait_for_requests(self, count: int) -> None:
        """multireq が count 件届くまで待つ。"""
        deadline = time.monotonic() + 10
        while self.received < count:
            if time.monotonic() > deadline:
                raise TimeoutError(f"unit received {self.received} of {count} requests")
            time.sleep(0.01)

    @property
    def reads(self) -> list[str]:
        """読み取り (op=2) を受けたアドレス (到着順)。"""
        with self._lock:
            return list(self._reads)

    @property
    def writes(self) -> list[Write]:
        """受けた書き込み (op=3) (到着順)。"""
        with self._lock:
            return list(self._writes)

    @property
    def received(self) -> int:
        """届いた HTTP リクエストの数。"""
        with self._lock:
            return self._received

    @property
    def max_in_flight(self) -> int:
        """同時に処理していた HTTP リクエストの数の最大。"""
        with self._lock:
            return self._max_in_flight

    def _read(self, to: str) -> dict[str, Any]:
        if (rsc := self.read_rsc.get(to)) is not None:
            return {"fr": to, "rsc": rsc}
        if (pc := self.containers.get(to)) is None:
            return {"fr": to, "rsc": _RSC_NOT_FOUND}
        return {"fr": to, "pc": copy.deepcopy(pc), "rsc": _RSC_READ_OK}

    def _write(self, to: str, *, pc: object) -> dict[str, Any]:
        target = _write_target(pc, container=to.rsplit(".", 1)[-1])
        if target is None:
            return {"fr": to, "rsc": _RSC_BAD_PARAMETER}
        names, pv = target
        self._writes.append(Write(to, "/".join(names), pv))
        if self.write_rsc is not None:
            return {"fr": to, "rsc": self.write_rsc}
        if (root := self.containers.get(to)) is None:
            return {"fr": to, "rsc": _RSC_NOT_FOUND}
        if (leaf := _find(root, names=names)) is None:
            return {"fr": to, "rsc": _RSC_BAD_PARAMETER}
        leaf["pv"] = pv
        return {"fr": to, "rsc": _RSC_WRITE_OK}

    def _multireq(self, raw_body: bytes) -> dict[str, Any]:
        body: Any = json.loads(raw_body)
        responses: list[dict[str, Any]] = []
        with self._lock:
            for request in body["requests"]:
                to = request["to"]
                if request["op"] == _OP_READ:
                    self._reads.append(to)
                    responses.append(self._read(to))
                elif request["op"] == _OP_WRITE:
                    responses.append(self._write(to, pc=request.get("pc")))
                else:
                    responses.append({"fr": to, "rsc": _RSC_BAD_PARAMETER})
        return {"responses": responses}

    def _handler_class(self) -> type[BaseHTTPRequestHandler]:
        unit = self

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self) -> None:
                length = int(self.headers.get("Content-Length") or 0)
                raw_body = self.rfile.read(length)
                with unit._lock:
                    unit._received += 1
                    unit._in_flight += 1
                    unit._max_in_flight = max(unit._max_in_flight, unit._in_flight)
                try:
                    unit._released.wait()
                    reply = self._build_reply(raw_body)
                finally:
                    # 応答を送る前に減らす。送った後だと、応答を受けた API サーバーが始めた次の通信と重ねて数えうる。
                    with unit._lock:
                        unit._in_flight -= 1
                if reply is None:
                    # 応答を返さずに切断し、到達できない本体を模す。
                    self.close_connection = True
                    return
                # 応答を待たずに切断したクライアント (タイムアウトした API サーバー) への書き込みは失敗する。
                with suppress(BrokenPipeError, ConnectionResetError):
                    _send_reply(self, reply=reply)

            def _build_reply(self, raw_body: bytes) -> HttpReply | None:
                """本体の応答。到達できない本体を模すときは None。"""
                if not unit.reachable:
                    return None
                if self.path != _MULTIREQ:
                    return HttpReply(404, "text/plain", b"not found")
                if (reply := unit.reply) is not None:
                    return reply
                return HttpReply.json(unit._multireq(raw_body))

            @override
            def log_message(self, format: str, *args: Any) -> None:
                pass

        return Handler


def _write_target(pc: object, *, container: str) -> tuple[list[str], str] | None:
    """
    書き込み本文の pc から、書き込むリーフのパスと pv を取り出す。

    pc は根の名前がコンテナ名で、各階層の子が 1 つだけの鎖でなければならない。ノードの型 (pt) は
    コンテナが 1、リーフが 3。形が違えば None。
    """
    names: list[str] = []
    node: Any = pc
    try:
        if node["pn"] != container:
            return None
        while "pch" in node:
            children: Any = node["pch"]
            if not _is_node_type(node["pt"], pt=_PT_CONTAINER) or len(children) != 1:
                return None
            node = children[0]
            names.append(node["pn"])
        pv: Any = node["pv"]
        leaf_type: Any = node["pt"]
    except KeyError, TypeError:
        return None
    valid = (
        names and _is_node_type(leaf_type, pt=_PT_WRITE_LEAF) and isinstance(pv, str)
    )
    return (names, pv) if valid else None


def _is_node_type(value: object, *, pt: int) -> bool:
    # bool は int の派生なので、true を 1 とみなさないよう型を先に確かめる。
    return type(value) is int and value == pt


def _find(root: dict[str, Any], *, names: list[str]) -> dict[str, Any] | None:
    node = root
    for name in names:
        for child in node.get("pch", []):
            if child.get("pn") == name:
                node = child
                break
        else:
            return None
    return None if "pch" in node else node


def _send_reply(handler: BaseHTTPRequestHandler, *, reply: HttpReply) -> None:
    handler.send_response(reply.status)
    handler.send_header("Content-Type", reply.content_type)
    handler.send_header("Content-Length", str(len(reply.body)))
    handler.end_headers()
    handler.wfile.write(reply.body)


_QUERY_RANGE = "/api/v1/query_range"
# API サーバーが推移を読む問い合わせの 1 項。項は " or " でつながる。
_HISTORY_TERM_RE = re.compile(
    r"label_replace\(max\(avg_over_time\((?P<name>\w+)\[(?P<window>\d+)s\]\)\), "
    r'"(?P<label>\w+)", "(?P<value>\w+)", "", ""\)'
)
# PROMETHEUS_URL に含める認証情報。fake は認証を確かめないが、API の応答に出ないことをテストが確かめる。
PROMETHEUS_PASSWORD = "prometheus-password"  # noqa: S105 - テスト用のダミーの値


def prometheus_url(address: str) -> str:
    """
    address (`<host>:<port>`) の Prometheus を指す、PROMETHEUS_PASSWORD を含む PROMETHEUS_URL。

    認証情報は userinfo と、認証をする reverse proxy の下に置いた Prometheus を模す path の両方に入れる。
    """
    return f"http://reader:{PROMETHEUS_PASSWORD}@{address}/{PROMETHEUS_PASSWORD}"


class Series(NamedTuple):
    """Prometheus が記録した 1 つの系列。"""

    labels: Mapping[str, str]
    # (UNIX 時刻 (秒), 値) の、時刻の昇順の並び。
    samples: Sequence[tuple[float, float]]


class FakePrometheus:
    """
    Prometheus の HTTP API のうち、`GET /api/v1/query_range` だけを話す fake。

    `series` (メトリクス名 → 記録した系列) を記録として持つ。評価できる問い合わせは、API サーバーが推移を読む形
    (`label_replace(max(avg_over_time(<名前>[<秒>s])), "<ラベル>", "<値>", "", "")` を ` or ` でつないだもの)
    だけで、Prometheus と同じ意味で評価する: 各時刻 t で系列ごとに (t - 区間, t] の sample の平均を取り、
    その最大 (NaN はほかに値があれば除く) を、sample が無い時刻は除いて返す。PromQL の一般の評価は持たないので、
    ほかの形の問い合わせには 400 の bad_data を返す (API サーバーの問い合わせの形を変えたら、ここも合わせる)。
    `reply` を設定すると要求を解釈せずその応答を返す。
    `last_body` は直前に評価して返した応答の本文。
    """

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._server = ThreadingHTTPServer(("127.0.0.1", 0), self._handler_class())
        self._server.daemon_threads = True
        self.url = f"http://127.0.0.1:{self._server.server_port}"
        self.series: dict[str, list[Series]] = {}
        self.reply: HttpReply | None = None
        self.last_body: dict[str, Any] | None = None

    @classmethod
    @contextmanager
    def serve(cls) -> Generator[FakePrometheus]:
        prometheus = cls()
        thread = threading.Thread(target=prometheus._server.serve_forever, daemon=True)
        thread.start()
        try:
            yield prometheus
        finally:
            prometheus._server.shutdown()
            prometheus._server.server_close()

    def reset(self) -> None:
        """記録と、設定した応答を消す。"""
        with self._lock:
            self.series = {}
            self.reply = None
            self.last_body = None

    def _query_range(self, path: str) -> HttpReply:
        url = urlsplit(path)
        # PROMETHEUS_URL の path (prometheus_url) の下で応答するので、その部分は問わない。
        if not url.path.endswith(_QUERY_RANGE):
            return HttpReply(404, "text/plain", b"not found")
        params = {name: values[0] for name, values in parse_qs(url.query).items()}
        terms = [_HISTORY_TERM_RE.fullmatch(t) for t in params["query"].split(" or ")]
        if not all(terms):
            return HttpReply.json(
                {
                    "status": "error",
                    "errorType": "bad_data",
                    "error": "unsupported query",
                },
                status=400,
            )
        # Prometheus と同じく、ミリ秒に丸めた時刻で評価する。
        start, end, step = (
            round(float(params[name]) * 1000) for name in ("start", "end", "step")
        )
        times = [(start + k * step) / 1000 for k in range((end - start) // step + 1)]
        with self._lock:
            result = [
                series
                for term in terms
                if term is not None
                and (series := self._evaluate(term, times=times))["values"]
            ]
            self.last_body = {
                "status": "success",
                "data": {"resultType": "matrix", "result": result},
            }
            return HttpReply.json(self.last_body)

    def _evaluate(self, term: re.Match[str], *, times: list[float]) -> dict[str, Any]:
        window = int(term["window"])
        recorded = [
            ([at for at, _ in s.samples], [value for _, value in s.samples])
            for s in self.series.get(term["name"], [])
        ]
        values: list[list[Any]] = []
        for at in times:
            averages = []
            for sample_times, sample_values in recorded:
                lo = bisect.bisect_right(sample_times, at - window)
                hi = bisect.bisect_right(sample_times, at)
                if lo < hi:
                    averages.append(sum(sample_values[lo:hi]) / (hi - lo))
            if averages:
                finite = [a for a in averages if not math.isnan(a)]
                value = max(finite) if finite else math.nan
                values.append([at, _prometheus_float(value)])
        return {"metric": {term["label"]: term["value"]}, "values": values}

    def _handler_class(self) -> type[BaseHTTPRequestHandler]:
        prometheus = self

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self) -> None:
                reply = prometheus.reply
                if reply is None:
                    reply = prometheus._query_range(self.path)
                with suppress(BrokenPipeError, ConnectionResetError):
                    _send_reply(self, reply=reply)

            @override
            def log_message(self, format: str, *args: Any) -> None:
                pass

        return Handler


def _prometheus_float(value: float) -> str:
    """Prometheus の HTTP API が sample の値を書く形 (NaN・±Inf は NaN・+Inf・-Inf)。"""
    if math.isnan(value):
        return "NaN"
    if math.isinf(value):
        return "+Inf" if value > 0 else "-Inf"
    return repr(value)


class Api:
    """起動した API サーバーへの HTTP クライアント。"""

    def __init__(self, base_url: str, *, log_path: Path) -> None:
        self.base_url = base_url
        self._log_path = log_path

    def entries(self) -> int:
        """これまでに API サーバーのアプリに届いた HTTP の要求の数。"""
        log = self._log_path.read_text(encoding="utf-8")
        return sum(line.startswith(ENTRY_PREFIX) for line in log.splitlines())

    def wait_for_entries(self, count: int) -> None:
        """API サーバーのアプリに届いた HTTP の要求が count 件になるまで待つ。"""
        deadline = time.monotonic() + 10
        while self.entries() < count:
            if time.monotonic() > deadline:
                raise TimeoutError(
                    f"API server received {self.entries()} of {count} requests"
                )
            time.sleep(0.01)

    def request(
        self,
        method: str,
        *,
        path: str,
        json: object = None,
        headers: Mapping[str, str] | None = None,
    ) -> requests.Response:
        """json を JSON の本文にして送る。None なら本文を付けない。"""
        body = None if json is None else _to_json(json)
        content_type = {} if body is None else {"Content-Type": "application/json"}
        return self._send(
            method, path=path, body=body, headers={**content_type, **(headers or {})}
        )

    def get(self, path: str) -> requests.Response:
        return self.request("GET", path=path)

    def post(self, path: str, *, json: object = None) -> requests.Response:
        return self.request("POST", path=path, json=json)

    def post_bytes(
        self, path: str, *, body: bytes, content_type: str | None = "application/json"
    ) -> requests.Response:
        """
        本文をそのまま送る (JSON でない本文や、JSON の値でない NaN を含む本文)。

        content_type が None なら Content-Type を付けない。
        """
        headers = {} if content_type is None else {"Content-Type": content_type}
        return self._send("POST", path=path, body=body, headers=headers)

    def _send(
        self,
        method: str,
        *,
        path: str,
        body: bytes | None,
        headers: Mapping[str, str],
    ) -> requests.Response:
        # 並行に呼ばれるので Session を共有しない。実行環境の HTTP_PROXY などを使わず、loopback へ直接つなぐ。
        with requests.Session() as session:
            session.trust_env = False
            return session.request(
                method,
                f"{self.base_url}{path}",
                data=body,
                headers=headers,
                timeout=30,
            )


def _to_json(value: object) -> bytes:
    return json.dumps(value).encode()


def as_json(value: object) -> str:
    """
    JSON の値として比べるための表現。

    Python の == は True と 1、False と 0 を等しいとみなし、JSON の型の違いを見逃す。
    """
    return json.dumps(value, sort_keys=True)


@dataclass(frozen=True)
class Stack:
    """fake の空気清浄機と、それに接続した API サーバー。"""

    unit: FakeUnit
    api: Api


@dataclass(frozen=True)
class HistoryStack:
    """fake の Prometheus と、そこから推移を読む API サーバー。"""

    prometheus: FakePrometheus
    api: Api


# tests/asgi_probe.py が、HTTP の要求がアプリに届くたびに stderr に書く行の接頭辞。
ENTRY_PREFIX = "asgi-probe: entered"
_STARTED_RE = re.compile(r"Uvicorn running on (http://\S+)")
_SHUTDOWN_COMPLETE = "Application shutdown complete."


@contextmanager
def run_api(*, env: Mapping[str, str], log_path: Path) -> Generator[Api]:
    """
    `main:app` を包んだ `tests.asgi_probe:app` を、本番と同じく uvicorn と環境変数の設定で subprocess として起動する。

    実行環境の変数は coverage の計測に使うものだけを引き継ぎ、ほかは env だけを渡す。settings は名前の大小文字を
    区別せずに読むので、手元の `daikin_host` などが残ると実機に接続しうるため。proxy も同じ理由で渡さない。
    """
    child_env = {k: v for k, v in os.environ.items() if k.startswith("COVERAGE_")}
    child_env |= env
    command = [
        sys.executable,
        "-m",
        "uvicorn",
        "tests.asgi_probe:app",
        "--app-dir",
        "src",
        "--host",
        "127.0.0.1",
        "--port",
        "0",
        "--no-access-log",
    ]
    with log_path.open("w", encoding="utf-8") as log:
        process = subprocess.Popen(  # noqa: S603 - 引数は固定値と sys.executable だけ
            command,
            cwd=_PROJECT_ROOT,
            env=child_env,
            # このプロセスが終わると閉じ、サーバーが後を追って終了する (tests/asgi_probe.py)。
            stdin=subprocess.PIPE,
            stdout=subprocess.DEVNULL,
            stderr=log,
        )
    # 抜けるときに stdin のパイプを閉じる。
    with process:
        try:
            url = _wait_until_started(process, log_path=log_path)
        except BaseException:
            # 起動の失敗に加え、待機中の中断 (Ctrl-C 等) でもサーバーを残さない。
            process.kill()
            process.wait()
            raise
        try:
            yield Api(url, log_path=log_path)
        finally:
            _stop(process, log_path=log_path)


def _stop(process: subprocess.Popen[bytes], *, log_path: Path) -> None:
    """SIGTERM で終了させ、lifespan の終了処理と coverage の保存を通す。途中で落ちていたら失敗にする。"""
    if process.poll() is not None:
        raise RuntimeError(
            f"API server exited during the tests:\n{log_path.read_text(encoding='utf-8')}"
        )
    process.terminate()
    try:
        returncode = process.wait(timeout=10)
    except subprocess.TimeoutExpired:
        process.kill()
        process.wait()
        returncode = None
    # uvicorn は終了処理の後に SIGTERM を投げ直して終わり、lifespan の終了処理が失敗しても同じ終了コードになる。
    log = log_path.read_text(encoding="utf-8")
    if returncode not in {0, -signal.SIGTERM} or _SHUTDOWN_COMPLETE not in log:
        raise RuntimeError(f"API server did not stop cleanly ({returncode}):\n{log}")


def _wait_until_started(process: subprocess.Popen[bytes], *, log_path: Path) -> str:
    deadline = time.monotonic() + 30
    while time.monotonic() < deadline:
        output = log_path.read_text(encoding="utf-8")
        if match := _STARTED_RE.search(output):
            return str(match.group(1))
        if process.poll() is not None:
            raise RuntimeError(f"API server exited during startup:\n{output}")
        time.sleep(0.05)
    raise RuntimeError(
        f"API server did not start in time:\n{log_path.read_text(encoding='utf-8')}"
    )
