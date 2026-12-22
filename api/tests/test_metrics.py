"""
GET /api/metrics: 室温・湿度・空気の汚れを Prometheus の text format で返す (README「推移」)。

値は /api/status と同じで、本体が値を返さなかったメトリクスは sample を出さない。
本体の失敗は /api/status と同じく 502 / 504 にする (tests/test_unit_failures.py)。
"""

import pytest
from hypothesis import example, given, strategies as st

from tests import dsiot
from tests.dsiot import le_hex
from tests.harness import Stack

# README「推移」のメトリクスと、/api/status の項目。
_METRICS = {
    "daikin_temperature_celsius": "temperature_c",
    "daikin_humidity_percent": "humidity_pct",
    "daikin_pm25_level": "pm25_level",
    "daikin_dust_level": "dust_level",
    "daikin_odor_level": "odor_level",
}
# センサーのプロパティ: (パス, wire のバイト数, 符号の有無, 生成する値)。None はプロパティが本体に無い。
_SENSORS = {
    "temperature_c": (dsiot.TEMPERATURE, 2, True, st.integers(-(2**15), 2**15 - 1)),
    "humidity_pct": (dsiot.HUMIDITY, 1, False, st.integers(0, 100)),
    "pm25_level": (dsiot.PM25_LEVEL, 1, False, st.integers(0, 5)),
    "dust_level": (dsiot.DUST_LEVEL, 1, False, st.integers(0, 5)),
    "odor_level": (dsiot.ODOR_LEVEL, 1, False, st.integers(0, 5)),
}


def _samples(text: str) -> dict[str, float]:
    """
    text format (https://prometheus.io/docs/instrumenting/exposition_formats/#text-based-format) の sample (名前 → 値)。

    各行は改行で終わり、各 sample の前にはその名前の gauge の TYPE 行がある。
    """
    assert text == "" or text.endswith("\n")
    gauges: set[str] = set()
    samples: dict[str, float] = {}
    for line in text.splitlines():
        match line.split():
            case ["#", "TYPE", name, "gauge"]:
                gauges.add(name)
            case ["#", *_] | []:
                pass
            # sample の行は、名前・値と、省略できる timestamp。
            case [name, value, *_]:
                assert name in gauges
                assert name not in samples
                samples[name] = float(value)
            case _:
                pytest.fail(f"unexpected line: {line!r}")
    return samples


@given(
    values=st.fixed_dictionaries(
        {field: st.none() | values for field, (_, _, _, values) in _SENSORS.items()}
    )
)
@example(values=dict.fromkeys(_SENSORS)).via("本体がセンサー値を返さない")
def test_metrics_match_status(*, stack: Stack, values: dict[str, int | None]) -> None:
    stack.unit.reset()
    leaves = dsiot.mck706a_status()
    for field, (path, length, signed, _) in _SENSORS.items():
        value = values[field]
        if value is None:
            del leaves[path]
        else:
            leaves[path] = dsiot.hex_leaf(le_hex(value, length=length, signed=signed))
    stack.unit.containers[dsiot.STATUS] = dsiot.tree("dgc_status", leaves=leaves)

    response = stack.api.get("/api/metrics")
    status = stack.api.get("/api/status").json()

    assert response.status_code == 200
    assert response.headers["Content-Type"].startswith("text/plain; version=0.0.4")
    samples = _samples(response.text)
    assert set(samples) == {
        name for name, field in _METRICS.items() if values[field] is not None
    }
    assert samples == {name: status[_METRICS[name]] for name in samples}


def test_metrics_of_readme_example(stack: Stack) -> None:
    """README「状態を読む」の例の本体の状態では、その例のセンサー値になる。"""
    stack.unit.reset()

    response = stack.api.get("/api/metrics")

    assert response.status_code == 200
    assert _samples(response.text) == {
        "daikin_temperature_celsius": 23.0,
        "daikin_humidity_percent": 73,
        "daikin_pm25_level": 0,
        "daikin_dust_level": 0,
        "daikin_odor_level": 0,
    }
