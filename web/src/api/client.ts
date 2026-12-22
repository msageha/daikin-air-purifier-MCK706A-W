/**
 * API の呼び出し。`generated.ts` は、`mise run openapi-client` が API の OpenAPI から orval で生成する。
 */
import {
  type AirStatus,
  type Course,
  type FanSpeed,
  getHistory,
  getStatus,
  type History,
  type HistoryRange,
  type HumiditySetting,
  postCourse,
  postFanSpeed,
  postHumidify,
  postHumiditySetting,
  postPower,
} from "./generated";

export function fetchStatus(signal: AbortSignal): Promise<AirStatus> {
  return getStatus({ signal });
}

export function fetchHistory(range: HistoryRange, signal: AbortSignal): Promise<History> {
  return getHistory({ range }, { signal });
}

export async function setPower(on: boolean): Promise<void> {
  await postPower({ on });
}

export async function setHumidify(on: boolean): Promise<void> {
  await postHumidify({ on });
}

/**
 * コース・風量・湿度設定は、書き込み先 (運転切替の側・コース) を画面に表示した状態から指定する。
 * 省くと API は書き込む時点の本体の状態から書き込み先を決め、画面を読んだ後に本体の状態が変わっていると、
 * 表示とは別の設定を変えてしまう。
 */
export async function setCourse(
  course: Course,
  { humidify }: { humidify: boolean },
): Promise<void> {
  await postCourse({ course, humidify });
}

export async function setFanSpeed(
  fanSpeed: FanSpeed,
  { humidify }: { humidify: boolean },
): Promise<void> {
  await postFanSpeed({ fan_speed: fanSpeed, humidify });
}

export async function setHumiditySetting(
  humiditySetting: HumiditySetting,
  { course }: { course: Course },
): Promise<void> {
  await postHumiditySetting({ humidity_setting: humiditySetting, course });
}
